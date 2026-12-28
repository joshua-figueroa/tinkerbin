package config

import "fmt"

type Config struct {
	ListenAddress string
	DatabaseURL   string
	VisionAddress string
	Ideas         Ideas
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
	ideas, err := loadIdeas(getenv)
	if err != nil {
		return Config{}, err
	}
	cfg.Ideas = ideas
	return cfg, nil
}

func valueOrDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}
