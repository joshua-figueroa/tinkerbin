package config

import (
	"log/slog"
	"slices"
	"strings"
	"testing"

	"github.com/joshua-figueroa/tinkerbin/internal/logging"
)

func TestLoad_Defaults(t *testing.T) {
	values := map[string]string{"DATABASE_URL": "postgres://test"}
	cfg, err := Load(func(key string) string { return values[key] })
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if cfg.ListenAddress != ":8080" {
		t.Errorf("ListenAddress = %q, want %q", cfg.ListenAddress, ":8080")
	}
	if cfg.VisionAddress != "" {
		t.Errorf("VisionAddress = %q, want empty", cfg.VisionAddress)
	}
	if cfg.DatabaseURL != values["DATABASE_URL"] {
		t.Errorf("DatabaseURL = %q, want %q", cfg.DatabaseURL, values["DATABASE_URL"])
	}
}

func TestLoad_ReadsEnvironment(t *testing.T) {
	values := map[string]string{
		"DATABASE_URL":          "postgres://test",
		"TINKERBIN_LISTEN_ADDR": ":9000",
		"TINKERBIN_VISION_ADDR": "localhost:50051",
	}
	cfg, err := Load(func(key string) string { return values[key] })
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if cfg.ListenAddress != ":9000" || cfg.VisionAddress != "localhost:50051" {
		t.Errorf("Load() = %+v, want listen :9000 and vision localhost:50051", cfg)
	}
}

func TestLoad_RequiresDatabaseURL(t *testing.T) {
	_, err := Load(func(string) string { return "" })
	if err == nil || !strings.Contains(err.Error(), "DATABASE_URL") {
		t.Fatalf("Load() error = %v, want error mentioning DATABASE_URL", err)
	}
}

func TestLoad_Logging(t *testing.T) {
	tests := []struct {
		name, format, level string
		wantFormat          logging.Format
		wantLevel           slog.Level
		wantError           string
	}{
		{name: "defaults", wantFormat: logging.FormatJSON, wantLevel: slog.LevelInfo},
		{name: "chosen", format: "text", level: "debug", wantFormat: logging.FormatText, wantLevel: slog.LevelDebug},
		{name: "unknown format", format: "xml", wantError: "TINKERBIN_LOG_FORMAT"},
		{name: "unknown level", level: "loud", wantError: "TINKERBIN_LOG_LEVEL"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			values := map[string]string{
				"DATABASE_URL":         "postgres://test",
				"TINKERBIN_LOG_FORMAT": test.format,
				"TINKERBIN_LOG_LEVEL":  test.level,
			}
			cfg, err := Load(func(key string) string { return values[key] })
			if test.wantError != "" {
				if err == nil || !strings.Contains(err.Error(), test.wantError) {
					t.Fatalf("Load() error = %v, want error mentioning %s", err, test.wantError)
				}
				return
			}
			if err != nil {
				t.Fatalf("Load() error = %v", err)
			}
			if cfg.LogFormat != test.wantFormat || cfg.LogLevel != test.wantLevel {
				t.Errorf("logging = %s %s, want %s %s", cfg.LogFormat, cfg.LogLevel, test.wantFormat, test.wantLevel)
			}
		})
	}
}

func TestLoad_HostedOrigins(t *testing.T) {
	tests := []struct {
		name, value string
		want        []string
		wantError   bool
	}{
		{name: "unset"},
		{name: "one", value: "https://one.example", want: []string{"https://one.example"}},
		{name: "several", value: "https://one.example, https://two.example:8443", want: []string{"https://one.example", "https://two.example:8443"}},
		{name: "one of several is not HTTPS", value: "https://one.example,http://two.example", wantError: true},
		{name: "trailing slash", value: "https://one.example/", wantError: true},
		{name: "trailing comma", value: "https://one.example,", wantError: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			values := map[string]string{
				"DATABASE_URL":            "postgres://test",
				"TINKERBIN_MODE":          Hosted,
				"TINKERBIN_HOSTED_ORIGIN": test.value,
			}
			cfg, err := Load(func(key string) string { return values[key] })
			if test.wantError {
				if err == nil || !strings.Contains(err.Error(), "TINKERBIN_HOSTED_ORIGIN") {
					t.Fatalf("Load() error = %v, want error mentioning TINKERBIN_HOSTED_ORIGIN", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("Load() error = %v", err)
			}
			if !slices.Equal(cfg.Origins, test.want) {
				t.Errorf("Origins = %q, want %q", cfg.Origins, test.want)
			}
		})
	}
}
