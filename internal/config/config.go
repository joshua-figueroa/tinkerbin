package config

import (
	"fmt"
	"strconv"
)

type Config struct {
	ListenAddress string
	DatabaseURL   string
	VisionAddress string
	// FakeAI serves sample AI responses, for development and browser tests.
	FakeAI bool
}

func Load(getenv func(string) string) (Config, error) {
	cfg := Config{
		ListenAddress: valueOrDefault(getenv("TINKERBIN_LISTEN_ADDR"), ":8080"),
		DatabaseURL:   getenv("DATABASE_URL"),
		VisionAddress: getenv("TINKERBIN_VISION_ADDR"),
	}
	if cfg.DatabaseURL == "" {
		return Config{}, fmt.Errorf("DATABASE_URL is required")
	}
	fakeAI, err := strconv.ParseBool(valueOrDefault(getenv("TINKERBIN_FAKE_AI"), "false"))
	if err != nil {
		return Config{}, fmt.Errorf("TINKERBIN_FAKE_AI must be true or false")
	}
	cfg.FakeAI = fakeAI
	return cfg, nil
}

func valueOrDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}
