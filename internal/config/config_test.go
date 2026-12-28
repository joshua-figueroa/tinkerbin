package config

import (
	"strings"
	"testing"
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
