---
name: custom-fritzing
description: Create or adapt accurate Fritzing parts from a component name, model, URL, datasheet, photos, or a user-provided part file; use when a custom physical component drawing or importable Fritzing part is needed.
---

# Custom Fritzing parts

Create a Fritzing deliverable for the exact hardware variant the user identifies. Inputs can be a product/component URL, manufacturer and model, supplier links, datasheets, uploaded front/back/detail photos, or a user-provided `.fzpz`. Links and files are optional when the variant and its physical and electrical mapping can be verified from available evidence. Do not ask for more references just to follow a template.

## Resolve the hardware

- Confirm the exact product, revision, package, connector orientation, and pin numbering. Use manufacturer documentation, board markings, schematics, datasheets, and clear photos as evidence. Distinguish similarly named variants.
- Search the user's local Fritzing libraries and project files for an exact part first when useful; then check reputable public Fritzing sources. Compare the actual board outline, hole/header layout, connector order, and pin names. A near match is not an exact match.
- Check each part's provenance and license before reusing its FZP or artwork. Reuse an exact part only when its terms allow the intended use. If no suitable licensed exact part exists, make original vector artwork from verified measurements and use original SVG IDs and connector mappings. Treat photos as evidence by default; include photo artwork only when the user supplied it with permission or its license clearly allows reuse. Keep required attribution and share-alike notices with the deliverable.
- Use a datasheet or board pinout for electrical labels, and physical measurements or scaled, near-orthogonal photos for placement. Cross-check front and back views against silkscreen and pin 1. A perspective photo alone does not establish dimensions or pin order.
- Do not infer, fill in, or silently reorder uncertain pins. If reasonable source checks leave conflicting evidence about the exact variant, electrical pinout, orientation, or dimensions, and that conflict changes the mapping, ask a focused question before encoding it. If evidence is merely unavailable, do not ask for routine materials or guess: map only verified connectors and state what remains unresolved. State measured tolerances where useful.

## Build and check the part

- For a normal request for a Fritzing part, provide a complete multi-view `.fzpz` appropriate to the part: breadboard, schematic, PCB, and icon views where they make sense. Keep connector IDs stable and unique; use explicit human-readable connector names and consistent pin-number/terminal mappings across views. Do not rename IDs casually between revisions.
- Give each connector's FZP `<p>` entries SVG element IDs that exist in that view. Include a terminal ID at the actual wire/solder point where appropriate. Use consistent scale and documented physical dimensions; set SVG `width`, `height`, and `viewBox` to agree. Keep the origin and registration consistent across views. Model top and bottom PCB views using the correct Fritzing side and mirror convention; validate orientation from the board's pin 1 and markings rather than flipping labels by eye.
- Check connector count and order against the physical part and its authoritative pinout. Verify every name, number, SVG ID, terminal position, and view reference; inspect labels at the intended scale for clipping, overlap, or ambiguity. Open the packaged part in Fritzing when available and inspect each view. Report the sources used, license/provenance, generated files, and checks completed.
- When the requested target is Tinkerbin's component drawing, use its breadboard-only `.fzpz` contract described in [the Tinkerbin reference](references/tinkerbin-drawings.md). Do not mistake that upload format for a complete multi-view Fritzing part. Upload to Tinkerbin only when the user asked for that write, and preserve the component inventory.

## Invocation examples

- Claude Code: `/custom-fritzing Create a Fritzing part for the E-Gizmo EGBT-04MS Bluetooth Shield (77003998). Use the product identity and any available board photos or pinout references; verify the header labels and orientation, then make a multi-view .fzpz.`
- Codex: `$custom-fritzing Create a Fritzing part for the E-Gizmo EGBT-04MS Bluetooth Shield (77003998). Use the product identity and any available board photos or pinout references; verify the header labels and orientation, then make a multi-view .fzpz.`
