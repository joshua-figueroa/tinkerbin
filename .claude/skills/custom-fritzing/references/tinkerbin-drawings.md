# Tinkerbin component drawings

Read this only when the user wants a Tinkerbin component drawing or asks to upload a generated part there. Tinkerbin stores one breadboard SVG and its mapped pins for an existing inventory component. That is not a complete multi-view Fritzing part.

## Find and package a candidate

- Inspect the app's local Fritzing library and existing project `data/fzpz` files for the exact variant. The drawing API can search the installed library with `GET /api/fritzing/parts?q=<query>`; `library_ready: false` means no local library is available. Inspect a match with `GET /api/fritzing/part?id=<library-part-id>` and its SVG with `GET /api/fritzing/part/image?id=<library-part-id>`. Confirm the pin names and coordinates against the hardware before using a match.
- Make a ZIP `.fzpz` with exactly one part definition named `part.<slug>.fzp` and its breadboard picture named `svg.breadboard.<slug>.svg`. In the FZP, set the breadboard image path to `breadboard/<slug>.svg`. Use the same slug in both names.
- Give every connector a stable unique `id` and explicit electrical `name`. For each `views/breadboardView/p`, make `svgId` and, when present, `terminalId` refer to real, visible SVG elements. Put terminal IDs at the point a wire attaches. Tinkerbin reads the terminal element's center first, falling back to the `svgId` element's center; a connector with no name falls back to its opaque ID. Repeated names are automatically suffixed `.1`, `.2`, so label distinct pins explicitly where their function differs.
- Keep the SVG root's dimensions and `viewBox` valid and consistent with the physical scale. Preserve clear pin spacing and labels. The importer must be able to measure every mapped connector in the breadboard SVG; IDs that exist only in hidden definitions do not count.
- The archive reader accepts one `.fzp`, requires its referenced breadboard SVG, and limits uploads to 8 MB and 64 archive entries. It ignores other Fritzing views for this Tinkerbin drawing path. Retain the full multi-view files separately if the user requested them.

## Validate and upload

- When possible, validate the packaged archive with Tinkerbin's `fritzing.ReadArchive` importer. If the app is available and the user asked to upload, the drawing upload route runs the same importer before saving. If uploading is not requested, do not POST just to test: inspect the XML/SVG references and open the archive in Fritzing if available.
- Upload only to an existing component the user identified, using `POST /api/components/{component-uuid}/drawing` with the `.fzpz` bytes and `Content-Type: application/zip`. The route saves a component drawing and replaces that component's previous drawing if it has one; it does not create a component or adjust inventory. Before replacement, fetch and retain the current drawing SVG and listing metadata, and report that the previous drawing will be replaced.
- After an authorized upload, verify the component appears in `GET /api/component-drawings` with expected title, dimensions, and pin names, then fetch and inspect `GET /api/components/{component-uuid}/drawing/image`. Confirm the SVG and coordinates correspond to the uploaded version. Do not call inventory creation, editing, deletion, or stock endpoints as part of this workflow.
