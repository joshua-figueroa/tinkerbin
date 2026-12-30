package workshop

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
)

//go:embed assets/fritzing/*.fzpz
var sampleFritzingParts embed.FS

const fritzingPartsCommitURL = "https://github.com/fritzing/fritzing-parts/tree/27535f2fd02097be9bed229b75aa8e9be282a4a0"

type sampleDrawing struct {
	component string
	archive   string
	source    string
}

var sampleDrawings = []sampleDrawing{
	{component: "Arduino Uno R3 CH340", archive: "assets/fritzing/uno.fzpz", source: "core/arduino_Uno_Rev3(fix).fzp"},
	{component: "Breadboard", archive: "assets/fritzing/breadboard.fzpz", source: "core/breadboard.fzp"},
	{component: "Button switch", archive: "assets/fritzing/pushbutton.fzpz", source: "core/pushbutton_4_horizontal.fzp"},
	{component: "Passive buzzer", archive: "assets/fritzing/buzzer.fzpz", source: "core/sparkfun-electromechanical-buzzer-pth.fzp"},
	{component: "220 ohm resistor", archive: "assets/fritzing/resistor.fzpz", source: "core/resistor_5band.fzp"},
	{component: "1k ohm resistor", archive: "assets/fritzing/resistor.fzpz", source: "core/resistor_5band.fzp"},
	{component: "10k ohm resistor", archive: "assets/fritzing/resistor.fzpz", source: "core/resistor_5band.fzp"},
	{component: "Photoresistor", archive: "assets/fritzing/photoresistor.fzpz", source: "core/LDR_photocell_300mil_v5.fzp"},
	{component: "Tilt switch", archive: "assets/fritzing/tilt-switch.fzpz", source: "core/Tilt switch.fzp"},
	{component: "Thermistor", archive: "assets/fritzing/thermistor.fzpz", source: "core/thermistor_300mil.fzp"},
	{component: "Red LED", archive: "assets/fritzing/red-led.fzpz", source: "core/LED-generic-5mm_6852162_005.fzp"},
}

func seedDrawings(ctx context.Context, tx pgx.Tx) error {
	for _, asset := range sampleDrawings {
		archive, err := sampleFritzingParts.ReadFile(asset.archive)
		if err != nil {
			return fmt.Errorf("read embedded Fritzing part %s: %w", asset.archive, err)
		}
		drawing, err := fritzing.ReadArchive(archive)
		if err != nil {
			return fmt.Errorf("read embedded Fritzing drawing for %s: %w", asset.component, err)
		}
		if err := fritzing.ValidatePassiveSVG(drawing.SVG); err != nil {
			return fmt.Errorf("validate embedded Fritzing drawing for %s: %w", asset.component, err)
		}
		var componentID uuid.UUID
		if err := tx.QueryRow(ctx, "select id from public.components where name=$1", asset.component).Scan(&componentID); err != nil {
			return fmt.Errorf("find sample component %s for its drawing: %w", asset.component, err)
		}
		pins, err := json.Marshal(drawing.Pins)
		if err != nil {
			return fmt.Errorf("encode pins for sample component %s: %w", asset.component, err)
		}
		notes := fmt.Sprintf("Artwork from Fritzing/fritzing-parts, source %s (%s). Licensed CC BY-SA 3.0 Unported. SVG metadata and unsupported features were removed for hosted passive SVG use. Kit source: %s", fritzingPartsCommitURL, asset.source, kitSourceURL)
		_, err = tx.Exec(ctx, `insert into public.component_drawings
			(component_id,title,source,source_notes,svg,width,height,pins)
			values ($1,$2,'library',$3,$4,$5,$6,$7)`,
			componentID, drawing.Title, notes, drawing.SVG, drawing.Width, drawing.Height, pins)
		if err != nil {
			return fmt.Errorf("save sample drawing for %s: %w", asset.component, err)
		}
	}
	return nil
}
