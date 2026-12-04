# Higgsfield workflow walkthroughs

Two editable DSM pages reproduce the screenshot walkthroughs made in Paper.
They contain 12 live-app screenshots captured on 20 October 2026, numbered
steps, evidence notes, and the boundary between observed controls and untested
generation or export. No state transitions are needed for this document.

From the repository root, start the editor:

```sh
npm run canvas:higgsfield
```

Open <http://127.0.0.1:4196/?page=pages>. Select a flow in the left sidebar, then click **Fit width** to read it from the top.
Scroll over the canvas background to zoom. Hold Space and drag to pan. Select
text or an image to edit it in Details. Page groups keep each step together.
Use Insert into page → Screenshot or image to add another screenshot. Text
supports explicit line breaks; it does not reflow automatically on resize.

`content.json` holds the source copy. `assets/` holds the original screenshots.
The generated `components/` files embed each image, so SVG exports are portable.
The project keeps its own type tokens and Editorial walkthrough design system.
`.dsm/canvas.json` stores its boards and selection.

The generated definitions are editable. To rebuild them from `content.json`
and `assets/`, stop this example's canvas server and run:

```sh
node examples/higgsfield-workflows/build.js
npm run check -- --project examples/higgsfield-workflows --brief
```

Rebuild replaces the generated component files and their manual edits. It
preserves an existing canvas document. The generator measures Arial and Arial
Black on macOS; other hosts use the toolkit's approximate text measurement.

Source: [the Paper walkthrough](https://app.paper.design/file/01M5A2F05VPY9E4HNFCZK75ADP/p-1-0).
The Higgsfield session used no uploads or paid generations. The account had no
credits. Completed generation, visual continuity and final export remain
untested, as stated on the pages.
