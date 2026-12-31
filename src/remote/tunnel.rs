//! Your other Mac's desktop app, opening this one's projects.
//!
//! The desktop app talks to its own Mac's daemon over a WebSocket on
//! loopback: the projects and sessions, every command, and each terminal's
//! raw bytes. Another Mac's app wants exactly that, so this passes one such
//! connection through the port and token the phone view already uses.
//!
//! ```text
//! app there → its daemon (/machine/mbp6/ws) → tailnet → here (/desktop/ws)
//!           → this Mac's daemon (/ws)
//! ```
//!
//! It opens nothing new: whoever holds the token can already type into the
//! terminals here.

use super::http::Request;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpStream};
use std::sync::Mutex;
use std::time::Duration;

pub const PATH: &str = "/desktop/ws";

/// The app there pings every 15 seconds; a Mac that went to sleep does not,
/// and its connection must not stay open for good.
const QUIET: Duration = Duration::from_secs(60);

static DAEMON: Mutex<Option<(u16, String)>> = Mutex::new(None);

/// The daemon in this process is up on this loopback port, with this token.
pub fn offer(port: u16, token: &str) {
    if let Ok(mut daemon) = DAEMON.lock() {
        *daemon = Some((port, token.to_string()));
    }
}

/// False in the TUI, which has no daemon to connect to.
pub fn available() -> bool {
    DAEMON.lock().is_ok_and(|daemon| daemon.is_some())
}

/// Pass one authorized connection to the daemon until either side leaves.
pub fn serve(request: &Request, mut stream: TcpStream) {
    if let Err(err) = splice(request, &stream) {
        crate::logger::warn(format!("another Mac's connection failed: {err}"));
        let _ = stream.write_all(
            b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
    }
    let _ = stream.shutdown(Shutdown::Both);
}

fn splice(request: &Request, stream: &TcpStream) -> std::io::Result<()> {
    let (port, token) = DAEMON
        .lock()
        .ok()
        .and_then(|daemon| daemon.clone())
        .ok_or_else(|| std::io::Error::other("the desktop daemon is not running"))?;
    let mut daemon = TcpStream::connect((Ipv4Addr::LOCALHOST, port))?;
    let mut head = format!("GET /ws?token={token}&peer=1 HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n");
    for header in request.headers() {
        let name = header.field.as_str().as_str().to_ascii_lowercase();
        if name == "upgrade" || name == "connection" || name.starts_with("sec-websocket-") {
            head.push_str(&format!("{name}: {}\r\n", header.value));
        }
    }
    head.push_str("\r\n");
    daemon.write_all(head.as_bytes())?;

    stream.set_read_timeout(Some(QUIET))?;
    stream.set_write_timeout(Some(QUIET))?;
    let _ = stream.set_nodelay(true);
    let _ = daemon.set_nodelay(true);
    let (from_app, to_daemon) = (stream.try_clone()?, daemon.try_clone()?);
    let up = std::thread::spawn(move || copy(from_app, to_daemon));
    copy(daemon, stream.try_clone()?);
    let _ = up.join();
    Ok(())
}

/// Copy until either end closes, then close both so the other copy ends too.
fn copy(mut from: TcpStream, mut to: TcpStream) {
    let mut buffer = [0u8; 32 * 1024];
    while let Ok(read) = from.read(&mut buffer) {
        if read == 0 || to.write_all(&buffer[..read]).is_err() {
            break;
        }
    }
    let _ = from.shutdown(Shutdown::Both);
    let _ = to.shutdown(Shutdown::Both);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn a_connection_reaches_the_daemon_with_its_own_token_and_not_the_callers() {
        let daemon = TcpListener::bind("127.0.0.1:0").unwrap();
        let front = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut app = TcpStream::connect(front.local_addr().unwrap()).unwrap();
        app.write_all(
            b"GET /desktop/ws?t=phone-token HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\n\
              Connection: Upgrade\r\nSec-WebSocket-Key: abc\r\nCookie: private\r\n\r\n",
        )
        .unwrap();
        let (mut stream, _) = front.accept().unwrap();
        let request = Request::read(&mut stream).unwrap();
        offer(daemon.local_addr().unwrap().port(), "daemon-token");
        assert!(available());
        let serving = std::thread::spawn(move || serve(&request, stream));

        let (mut inside, _) = daemon.accept().unwrap();
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            let mut byte = [0];
            inside.read_exact(&mut byte).unwrap();
            head.push(byte[0]);
        }
        let head = String::from_utf8(head).unwrap();
        assert!(head.starts_with("GET /ws?token=daemon-token&peer=1 HTTP/1.1\r\n"));
        assert!(head.contains("sec-websocket-key: abc\r\n"));
        assert!(!head.contains("phone-token") && !head.contains("private"));

        let mut got = [0; 4];
        inside.write_all(b"down").unwrap();
        app.read_exact(&mut got).unwrap();
        assert_eq!(&got, b"down");
        app.write_all(b"up!!").unwrap();
        inside.read_exact(&mut got).unwrap();
        assert_eq!(&got, b"up!!");

        // The window there closed: the daemon's side must not stay open.
        drop(app);
        assert_eq!(inside.read(&mut got).unwrap(), 0);
        serving.join().unwrap();
    }
}
