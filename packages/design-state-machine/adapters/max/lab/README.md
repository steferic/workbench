# State lab (Max adapter)

The state lab runs a Max for Live device's real display scripts in a browser,
on a lab clock. Use it to review states, transitions and motion without Live.

```sh
# from the consumer repo (it has a lab.config.json)
npm run lab            # → http://127.0.0.1:5174/
```

## What runs, and what does not

| Runs in the lab | Does not run |
|---|---|
| Every `v8ui` display script, as a classic script in its own iframe | DSP, `gen~`, `buffer~` contents |
| `mgraphics` on Canvas2D, `Task`, `Date.now`, `max.getcolor`, `LiveAPI` (the fold observer), `Dict`, `Buffer` | The engine `v8` script and native externals |
| Patch cords through `prepend`, `append`, `t`, `sel`, `route`, `delay`, `pipe`, `defer`, message boxes, `live.thisdevice` (`setwidth`), `thispatcher` (`script hide/show`) | Every other Max object (the log names them once) |
| Native `live.*` controls: drawn as approximations, and you can click and drag them | Live's own drawing of those controls |

A **scenario** stands in for the engine: it sends the display the messages
that the engine would send, or it fills the `buffer~` that the display reads.
Scenarios live in the consumer repo; see the header of `lab.js` for the format.

## Controls

- **Pause / Step / speed:** the lab clock. `Date.now()` and every `Task`
  follow it. Space pauses; `.` steps one frame (1/60 s).
- **Audio engine:** off stops every `Task`, as Live does when it has no audio
  output device. Use it to check that a display draws a correct still frame.
- **Theme:** the Live theme dumps from the probe. A display that reads
  `max.getcolor()` follows the theme; a fixed colour does not.
- **Motion:** sends the display's `motion` message (Full, Reduced, Static).
- **Device on / Fold / Preview / Reload:** the host events through
  `live.thisdevice` and the Live API observer.
- **State:** for a display with a DSM machine (a global `actor`), the active
  states and one button per event. A disabled button is an event that the
  current state does not accept.
- **Record:** a WebM file of the device canvas, as Live would show it.

## Limits

- The font is a substitute (Inter) because Ableton Sans ships only inside
  Live, so text widths differ a little.
- Live draws the native controls; the lab's drawings only place them and show
  their value and colours.
- Timing is the browser's frame rate, not Live's scheduler. The lab is for
  design review; the Live checks in `design/DSM.md` still decide.

## Files

| File | Job |
|---|---|
| `serve.js` | Local server (127.0.0.1). Serves only the folders that the config lists |
| `index.html`, `lab.js` | The page, the clock loop and the panels |
| `host.js` | The device: realms, Max stubs, drawing, pointer input |
| `patch.js` | The `.amxd` reader and the cord tracer (unit tests: `tests/lab-patch.test.js`) |
| `mgcanvas.js` | `mgraphics` on Canvas2D |
| `natives.js` | Drawings of the `live.*` controls |
