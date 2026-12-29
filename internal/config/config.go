package config

import (
	"fmt"
	"log/slog"

	"github.com/joshua-figueroa/tinkerbin/internal/logging"
)

type Config struct {
	ListenAddress string
	DatabaseURL   string
	VisionAddress string
	LogFormat     logging.Format
	LogLevel      slog.Level
}

func Load(getenv func(string) string) (Config, error) {
	cfg := Config{
		ListenAddress: valueOrDefault(getenv("TINKERBIN_LISTEN_ADDR"), ":8080"),
		DatabaseURL:   getenv("DATABASE_URL"),
		VisionAddress: getenv("TINKERBIN_VISION_ADDR"),
		LogFormat:     logging.Format(valueOrDefault(getenv("TINKERBIN_LOG_FORMAT"), string(logging.FormatJSON))),
	}
	if cfg.LogFormat != logging.FormatJSON && cfg.LogFormat != logging.FormatText {
		return Config{}, fmt.Errorf("TINKERBIN_LOG_FORMAT must be json or text, not %q", cfg.LogFormat)
	}
	if err := cfg.LogLevel.UnmarshalText([]byte(valueOrDefault(getenv("TINKERBIN_LOG_LEVEL"), "info"))); err != nil {
		return Config{}, fmt.Errorf("TINKERBIN_LOG_LEVEL must be debug, info, warn or error: %w", err)
	}
	if cfg.DatabaseURL == "" {
		return Config{}, fmt.Errorf("DATABASE_URL is required")
	}
	return cfg, nil
}

func valueOrDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}
