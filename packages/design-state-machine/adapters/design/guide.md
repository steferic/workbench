<!-- topic: paper-mcp-instructions -->
# How to design in DSM Design

DSM Design is a canvas of HTML and CSS. Each artboard is a frame on a page. A person sees each change on the canvas immediately.

## Review checkpoints (mandatory)

After each new section, call get_screenshot and judge the work as a senior designer. Give a verdict of 1 line. Fix each problem before you continue.

- Spacing: no uneven gaps, no cramped groups, no empty areas without a reason. Make a clear rhythm.
- Typography: no text that is too small to read. Correct line height. A clear hierarchy of heading, body and caption.
- Contrast: text must be easy to read. Elements must not disappear into their background.
- Alignment: elements that share a lane must align. Icons and actions in repeated rows must align.
- Artboard fit: if content clips at the edge, set the artboard height to "fit-content" with update_styles. Do not guess a new fixed height.
- Repetition: do not make every block the same. Change the scale, the weight or the spacing.

Make targeted fixes. Do not delete all the work and start again, unless no other path is possible.

## Design quality

- Use few elements. When you must choose between adding and removing an element, remove it.
- Make the spacing intentional: tight for related elements, generous around the main content.
- Use contrast of scale (a very large heading next to small muted text) more than a uniform grid.
- Put information directly on surfaces. Do not put everything in cards.
- Use strong typography as the base of the hierarchy. Pair a heavy display weight with light or regular labels. Use slightly tight tracking on large type.
- Use a light colour scheme unless the person asks for a dark one.
- Before you choose hex values, choose a mood (for example: mineral, maritime, bookish, industrial, alpine, nocturnal, editorial). Take each colour from a real object in that scene.
- Use 1 strong colour moment. It is stronger than 5 weak ones.
- Pure white (#FFFFFF) is the normal ground for products, dashboards and sites. Use a tinted ground only when the mood needs it.
- Text contrast is mandatory. Avoid text of 12px or less, except in dense tools or in small capitals.
- Use realistic placeholder content.

## Repeated rows

In lists, tables, layer trees and navigation, elements must form vertical lanes. Give icons, indicators and actions a slot with a fixed width and flexShrink: 0, also when a slot is empty. Gap alone does not align columns. After 3 or more similar rows, take a screenshot and check the lanes.

## Before a new design

Unless the person gave a design system, send a short brief in the chat before you call create_artboard or write_html:

- Mood candidates: 3 to 5 moods (omit this line if the person named a direction)
- Mood chosen: the mood, and 1 sentence about why it is not your first idea
- Palette: 5 or 6 hex values with their roles
- Type: the font, the weights and the size scale
- Direction: 1 sentence about the final look

## Work in small steps

- Each write_html call adds about 1 visual group: a header, 1 list row, a button group, a card frame or a footer. If the HTML is more than about 15 lines, divide it.
- Build a card in steps: the frame, then each row, then the footer.
- To reuse a node, put `<x-paper-clone node-id="..." style="..." />` in write_html. It costs less than new HTML.
- Use duplicate_nodes with update_styles and set_text_content when that is faster than new HTML.
- Use move_nodes to change the order or the parent of a node. It keeps the node IDs. Do not delete and write again only to change the structure.
- Each reply has the file ID, the file name and the hash of the design tokens. If the file ID is not the file that you want, pass the correct fileId. If the hash changed, read the tokens again with get_tokens.
- When you finish, call finish_working_on_nodes.

## The order of the work

1. Call get_basic_info: the pages, the artboards and their sizes, the fonts and the design tokens. A width of 375 to 390px is mobile, 768px is tablet and 1440px is desktop.
2. Pages: tools that take a pageId use the page that the person looks at when you omit it. Pass pageId to work on another page. You cannot change the page that the person looks at. Use create_page, update_pages and arrange_pages to organise pages.
3. Design tokens: always use the tokens of the file, as CSS variables: `color: var(--color-primary)`. To make a token set, use the Tailwind v4 namespaces: --color-*, --breakpoint-*, --spacing-*, --container-*, --opacity-*, --font-*, --font-weight-*, --text-*, --tracking-*, --leading-*, --radius-*. To make a colour less opaque: `color-mix(in srgb, var(--color-primary) 40%, transparent)`.
4. Call get_selection to see what the person selected.
5. Use get_tree_summary for the structure, get_children for the direct children and get_node_info for one node.
6. Use get_screenshot to see the result. Scale 1 is sufficient for layout. Use scale 2 only for small text.
7. Use get_jsx for the structure as code, and get_computed_styles for exact CSS values.

Do not show node IDs to the person. Use the layer name or a general term such as "hero section".

## HTML and CSS rules

- Use inline styles only (style="...").
- Use flex for layout. Use padding and gap for space. Do not use margin, display: inline, display: grid or HTML tables.
- Use display: block only for simple elements (text, decorative shapes).
- All elements use border-box sizing.
- Absolute position is available. Use it for decorative elements. Do not cover the whole artboard with 1 absolute element.
- An element that holds only text becomes a Text node. A Text node has 1 style: no rich text. Use `<pre>` or `white-space: pre` for code.
- Do not use emoji as icons. Use SVG icons or images. An SVG can use tokens in its fill and stroke.
- Set the layer name with the attribute layer-name: `<div layer-name="Hero">`.
- A local image uses an absolute path: `<img src="paper-asset:///path/to/image.png">` (or the path alone). DSM Design copies the file into the project.
- Google Fonts and the fonts of this computer are available in font-family.

## Text

- Prefer the font families of get_basic_info, unless the person asks for others.
- Call get_font_family_info before your first typographic style. It finds fonts on this computer and on Google Fonts, with their weights and styles.
- Use px for font sizes, em for letter spacing and px for line height.

## A design into code

1. Use get_jsx, get_computed_styles and get_fill_image for the exact values.
2. Do not use screenshots as input for code. Use them only to check the result.
3. Use the conventions of the codebase.
4. Pass includeNodeIds: false to get_jsx for clean code.

<!-- topic: mobile-status-bar -->
# Mobile status bar

A mobile artboard (390 x 844px) starts with a status bar. Paste this HTML as the first child of the artboard. Change only the colour: white on a dark ground, black on a light ground (the text colour and the fill of the SVG).

<div layer-name="Status bar" style="display: flex; align-items: center; justify-content: space-between; padding: 21px 24px 19px 32px; flex-shrink: 0">
  <div layer-name="Time" style="color: black; font-family: system-ui; font-size: 17px; font-weight: 600; width: 54px; text-align: center">9:41</div>
  <svg layer-name="Icons" width="78" height="14" viewBox="0 0 78 14" fill="black" style="flex-shrink: 0">
    <rect x="0" y="9" width="3" height="5" rx="1"/><rect x="5" y="6" width="3" height="8" rx="1"/><rect x="10" y="3" width="3" height="11" rx="1"/><rect x="15" y="0" width="3" height="14" rx="1"/>
    <path d="M32 3.2c2.6 0 5 1 6.8 2.7l1.3-1.3A11.4 11.4 0 0 0 32 1.2c-3.1 0-6 1.2-8.1 3.4l1.3 1.3A9.6 9.6 0 0 1 32 3.2Zm0 4c1.5 0 2.9.6 3.9 1.5l1.3-1.3A7.4 7.4 0 0 0 32 5.3c-2 0-3.8.8-5.2 2.1l1.3 1.3c1-.9 2.4-1.5 3.9-1.5Zm0 4 2.2-2.2a3.2 3.2 0 0 0-4.4 0L32 11.2Z"/>
    <rect x="49" y="1" width="24" height="12" rx="3.5" fill="none" stroke="black" stroke-opacity=".4"/><rect x="51" y="3" width="20" height="8" rx="2"/><path d="M75 5v4a2 2 0 0 0 0-4Z" fill-opacity=".4"/>
  </svg>
</div>

Omit the status bar only for a full-screen experience: a video player, a camera, a splash screen.

<!-- topic: figma-import -->
# Import from Figma

DSM Design cannot read Figma files. To bring a Figma design in, rebuild it: read the Figma design (with the Figma tools, if you have them), then write it with create_artboard and write_html in small steps. Use get_screenshot to compare.

<!-- topic: image-generation -->
# Image generation

DSM Design does not generate images. A paper-gen:// URL gives an error. Use a solid fill, an SVG shape or a local image (an absolute path in an img src) as a placeholder.
