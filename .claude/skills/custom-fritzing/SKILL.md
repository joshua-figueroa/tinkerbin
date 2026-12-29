---
name: custom-fritzing
description: Find and verify an existing Fritzing part before adapting or creating one; use when a physical component needs a Fritzing drawing or importable part.
---

# Custom Fritzing parts

Find and verify an existing Fritzing part for the exact hardware variant before creating original artwork or a new part. Inputs can be a product/component URL, manufacturer and model, supplier links, datasheets, uploaded front/back/detail photos, or a user-provided `.fzpz`. Links and files are optional when the variant and its physical and electrical mapping can be verified from available evidence. Do not ask for more references just to follow a template.

## Resolve the hardware

- Confirm the exact product, revision, package, connector orientation, and pin numbering. Use manufacturer documentation, board markings, schematics, datasheets, and clear photos as evidence. Distinguish similarly named variants.
- Search local Fritzing libraries, project files, and user-supplied archives, then search public sources for uploaded `.fzpz` or `.fzp` files before authoring. Use the exact model or part number, aliases, and Fritzing file terms; check the Fritzing forum and projects, manufacturer or GitHub sources, and reputable part libraries. Inspect a candidate's default breadboard view before creating anything. Compare its physical variant, board outline, hole/header layout, connector order, and pin names against the hardware. A search result or near match is not a verified usable part.
- Check each candidate's provenance and license, and verify that its archive and relevant views can be imported or used for the requested target. Reuse an exact part only when its mapping is verified and its terms allow the intended use. Only if no usable verified match is available, make original vector artwork from verified measurements and use original SVG IDs and connector mappings. Treat photos as evidence by default; include photo artwork only when the user supplied it with permission or its license clearly allows reuse. Keep required attribution and share-alike notices with the deliverable.
- Use a datasheet or board pinout for electrical labels, and physical measurements or scaled, near-orthogonal photos for placement. Cross-check front and back views against silkscreen and pin 1. A perspective photo alone does not establish dimensions or pin order.
- Do not infer, fill in, or silently reorder uncertain pins. If source checks leave conflicting evidence about the exact variant, electrical pinout, orientation, or dimensions, use only a verified subset when it is still useful; otherwise report the blocker and what could not be verified. Do not guess or ask the user to resolve the conflict. If evidence is merely unavailable, map only verified connectors and state what remains unresolved. State measured tolerances where useful.

## Build and check the part

- For a normal request for a Fritzing part, provide a complete multi-view `.fzpz` appropriate to the part: breadboard, schematic, PCB, and icon views where they make sense. Keep connector IDs stable and unique; use explicit human-readable connector names and consistent pin-number/terminal mappings across views. Do not rename IDs casually between revisions.
- Give each connector's FZP `<p>` entries SVG element IDs that exist in that view. Include a terminal ID at the actual wire/solder point where appropriate. Use consistent scale and documented physical dimensions; set SVG `width`, `height`, and `viewBox` to agree. Keep the origin and registration consistent across views. Model top and bottom PCB views using the correct Fritzing side and mirror convention; validate orientation from the board's pin 1 and markings rather than flipping labels by eye.
- Check connector count and order against the physical part and its authoritative pinout. Verify every name, number, SVG ID, terminal position, and view reference; inspect labels at the intended scale for clipping, overlap, or ambiguity. Open the packaged part in Fritzing when available and inspect each view. Report the sources used, license/provenance, generated files, and checks completed.
- When the requested target is Tinkerbin's component drawing, use its breadboard-only `.fzpz` contract described in [the Tinkerbin reference](references/tinkerbin-drawings.md). Do not mistake that upload format for a complete multi-view Fritzing part. Upload to Tinkerbin only when the user asked for that write, and preserve the component inventory.

## Invocation examples

- Claude Code: `/custom-fritzing Find an uploaded Fritzing part for the E-Gizmo EGBT-04MS Bluetooth Shield (77003998) using its part number and aliases. Inspect the default breadboard view and verify the variant, pins, import, and license; create an original multi-view .fzpz only if no usable verified match exists.`
- Codex: `$custom-fritzing Find an uploaded Fritzing part for the E-Gizmo EGBT-04MS Bluetooth Shield (77003998) using its part number and aliases. Inspect the default breadboard view and verify the variant, pins, import, and license; create an original multi-view .fzpz only if no usable verified match exists.`
