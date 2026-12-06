use rodio::source::Source;
use rodio::{Decoder, OutputStream, OutputStreamHandle, Sink};
use std::io::BufReader;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Brown noise generator source
pub struct BrownNoiseSource {
    sample_rate: u32,
    last_value: f32,
}

impl BrownNoiseSource {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate,
            last_value: 0.0,
        }
    }
}

impl Iterator for BrownNoiseSource {
    type Item = f32;

    fn next(&mut self) -> Option<Self::Item> {
        // Generate white noise
        let white: f32 = rand::random::<f32>() * 2.0 - 1.0;

        // Integrate (accumulate) to get brown noise
        // Scale factor controls the "brownness" - smaller = smoother
        self.last_value += white * 0.02;

        // Soft clamp to prevent runaway
        self.last_value = self.last_value.clamp(-1.0, 1.0);

        // Apply slight decay to keep it centered around zero
        self.last_value *= 0.999;

        Some(self.last_value * 0.3) // Volume scaling
    }
}

impl Source for BrownNoiseSource {
    fn current_frame_len(&self) -> Option<usize> {
        None // Infinite source
    }

    fn channels(&self) -> u16 {
        1 // Mono
    }

    fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    fn total_duration(&self) -> Option<Duration> {
        None // Infinite
    }
}

/// Audio player handle that manages the output stream and sink
pub struct AudioPlayer {
    _stream: OutputStream,
    _stream_handle: OutputStreamHandle,
    sink: Arc<Sink>,
}

impl AudioPlayer {
    pub fn new() -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let (stream, stream_handle) = OutputStream::try_default()?;
        let sink = Sink::try_new(&stream_handle)?;

        // Add brown noise source
        let source = BrownNoiseSource::new(44100);
        sink.append(source);

        Ok(Self {
            _stream: stream,
            _stream_handle: stream_handle,
            sink: Arc::new(sink),
        })
    }

    pub fn pause(&self) {
        self.sink.pause();
    }

    pub fn play(&self) {
        self.sink.play();
    }
}

/// Looping audio player for ambient sounds (cross-platform via rodio).
pub struct LoopingAudio {
    player: Option<LoopingPlayer>,
    was_playing: bool,
    wav_path: &'static str,
}

struct LoopingPlayer {
    _stream: OutputStream,
    sink: Sink,
}

impl LoopingAudio {
    pub fn new(wav_path: &'static str) -> Self {
        Self {
            player: None,
            was_playing: false,
            wav_path,
        }
    }

    /// Sync the player with the desired play state.
    pub fn sync(&mut self, should_play: bool) {
        if should_play == self.was_playing {
            return;
        }
        if should_play {
            if self.player.is_none() {
                match Self::create_player(self.wav_path) {
                    Ok(player) => self.player = Some(player),
                    Err(err) => {
                        crate::logger::warn(format!("ambient sound {}: {err}", self.wav_path));
                    }
                }
            }
            if let Some(ref player) = self.player {
                player.sink.play();
            }
        } else if let Some(ref player) = self.player {
            player.sink.pause();
        }
        self.was_playing = should_play;
    }

    /// Kill the player (for shutdown).
    pub fn kill(&mut self) {
        if let Some(player) = self.player.take() {
            player.sink.stop();
        }
    }

    fn create_player(path: &str) -> Result<LoopingPlayer, String> {
        let file = std::fs::File::open(path).map_err(|e| format!("cannot open: {e}"))?;
        // A Git LFS checkout without `git lfs pull` leaves a ~130-byte text
        // pointer where the WAV should be; say so instead of "decode error".
        if file.metadata().map(|m| m.len() < 1024).unwrap_or(false) {
            return Err("file is a Git LFS pointer, not audio: run `git lfs pull`".into());
        }
        let (stream, stream_handle) =
            OutputStream::try_default().map_err(|e| format!("no audio output: {e}"))?;
        let sink = Sink::try_new(&stream_handle).map_err(|e| format!("no audio sink: {e}"))?;
        // Streamed and looped as it plays: decoding a 60 MB WAV up front
        // stalled the caller's event loop for seconds.
        let source = Decoder::new_looped(BufReader::new(file))
            .map_err(|e| format!("cannot decode: {e}"))?;
        sink.append(source);
        Ok(LoopingPlayer {
            _stream: stream,
            sink,
        })
    }
}

/// An internet radio stream played by an external player (VLC, mpv or
/// ffplay), restarted with backoff when it exits.
pub struct Radio {
    url: &'static str,
    child: Option<Child>,
    started_at: Instant,
    retry_at: Option<Instant>,
    failures: u32,
}

impl Radio {
    pub fn new(url: &'static str) -> Self {
        Self {
            url,
            child: None,
            started_at: Instant::now(),
            retry_at: None,
            failures: 0,
        }
    }

    /// Sync the stream with the desired play state. Cheap to call every tick.
    pub fn sync(&mut self, should_play: bool) {
        if let Some(child) = self.child.as_mut() {
            if let Ok(Some(status)) = child.try_wait() {
                self.child = None;
                if self.started_at.elapsed() >= Duration::from_secs(30) {
                    self.failures = 0;
                }
                if should_play {
                    crate::logger::warn(format!("radio player exited ({status}); restarting"));
                    self.back_off();
                }
            }
        }
        if !should_play {
            self.stop();
            self.failures = 0;
            self.retry_at = None;
            return;
        }
        if self.child.is_some() || self.retry_at.is_some_and(|t| Instant::now() < t) {
            return;
        }
        match spawn_radio_player(self.url) {
            Ok(child) => {
                self.child = Some(child);
                self.started_at = Instant::now();
                self.retry_at = None;
            }
            Err(err) => {
                crate::logger::warn(format!("radio: {err}"));
                self.back_off();
            }
        }
    }

    pub fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            if let Err(err) = child.kill() {
                crate::logger::warn(format!("failed to stop radio process: {err}"));
            }
            let _ = child.wait();
        }
    }

    fn back_off(&mut self) {
        self.failures = self.failures.saturating_add(1);
        let secs = 2u64.saturating_pow(self.failures.min(6)).min(60);
        self.retry_at = Some(Instant::now() + Duration::from_secs(secs));
    }
}

impl Drop for Radio {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Players that can play an HTTP MP3 stream headless, best first, with the
/// arguments each needs before the URL.
const RADIO_PLAYERS: &[(&str, &[&str])] = &[
    ("vlc", &["--intf", "dummy", "--no-video", "--quiet"]),
    ("mpv", &["--no-video", "--really-quiet"]),
    ("ffplay", &["-nodisp", "-loglevel", "quiet"]),
];

fn spawn_radio_player(url: &str) -> Result<Child, String> {
    for (name, args) in RADIO_PLAYERS {
        let Some(bin) = find_player(name) else {
            continue;
        };
        return Command::new(&bin)
            .args(*args)
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("failed to start {}: {e}", bin.display()));
    }
    Err("no radio player found: install VLC, mpv or ffmpeg (ffplay)".into())
}

/// Find a player on PATH or where it is usually installed. A desktop app
/// started from Finder or the Dock gets a bare PATH without Homebrew, and
/// VLC's macOS app never puts itself on PATH at all.
fn find_player(name: &str) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    if let Some(found) = dirs.iter().map(|d| d.join(name)).find(|p| p.is_file()) {
        return Some(found);
    }
    if cfg!(target_os = "macos") && name == "vlc" {
        let app = PathBuf::from("/Applications/VLC.app/Contents/MacOS/VLC");
        if app.is_file() {
            return Some(app);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ambient_sounds_decode_as_looping_audio() {
        for name in ["ocean_waterside", "wind_chimes", "rainforest_rain"] {
            let path = format!("{}/assets/sounds/{name}.wav", env!("CARGO_MANIFEST_DIR"));
            let file = std::fs::File::open(&path).unwrap();
            if file.metadata().unwrap().len() < 1024 {
                eprintln!("skipping {name}: Git LFS pointer, run `git lfs pull`");
                continue;
            }
            let mut source = Decoder::new_looped(BufReader::new(file)).unwrap();
            assert!(source.sample_rate() > 0, "{name}");
            assert!(source.by_ref().take(4096).any(|s| s != 0), "{name} is silent");
        }
    }

    #[test]
    fn a_missing_player_is_not_found() {
        assert_eq!(find_player("no-such-radio-player-xyz"), None);
    }

    #[test]
    fn radio_backs_off_instead_of_respawning_every_tick() {
        let mut radio = Radio::new("http://127.0.0.1:9/none");
        radio.back_off();
        let first = radio.retry_at.unwrap();
        radio.back_off();
        assert!(radio.retry_at.unwrap() > first);
        radio.sync(false);
        assert!(radio.retry_at.is_none() && radio.failures == 0);
    }
}
