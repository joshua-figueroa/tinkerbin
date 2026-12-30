# Hosted sample inventory and drawing sources

The sample workshop inventory follows the Makerlab Basic Starter Kit for Uno R3, Set C listing (SKU MLE04351) at <https://makerlab.ph/products/makerlab-basic-starter-kit-for-uno-r3-with-tutorial-code-compatible-wi>.

The listing gives 30 resistors across 220 ohm, 1k ohm, and 10k ohm, and 15 LEDs across yellow, red, and green. The sample copy assumes an equal split, with ten of each resistor value and five of each LED color. Those assumptions are recorded in the inventory notes.

The Fritzing archives in `fritzing/` were assembled from the [Fritzing Parts Library](https://github.com/fritzing/fritzing-parts/tree/27535f2fd02097be9bed229b75aa8e9be282a4a0). Each archive contains the matching `.fzp` part and its breadboard SVG. SVG metadata and unsupported elements or attributes were removed to meet Tinkerbin's hosted passive SVG rules. The selected source part files are recorded in `internal/workshop/seed_drawings.go`.

Fritzing artwork is licensed under Creative Commons Attribution-ShareAlike 3.0 Unported. The included `Fritzing-LICENSE.txt` preserves the library's license notice. Adapted Fritzing drawings remain under CC BY-SA 3.0 Unported.
