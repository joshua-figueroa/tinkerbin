package config

import (
	"errors"
	"strings"
)

type Ideas struct {
	Provider       string
	APIKey         string
	Model          string
	MissingSetting string
}

func loadIdeas(getenv func(string) string) (Ideas, error) {
	cfg := Ideas{Provider: strings.TrimSpace(getenv("TINKERBIN_IDEAS_PROVIDER"))}
	var keySetting, modelSetting, defaultModel string
	switch cfg.Provider {
	case "":
		cfg.MissingSetting = "TINKERBIN_IDEAS_PROVIDER"
		return cfg, nil
	case "fake":
		return cfg, nil
	case "anthropic":
		keySetting, modelSetting, defaultModel = "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "claude-sonnet-5-6"
	case "openai":
		keySetting, modelSetting, defaultModel = "OPENAI_API_KEY", "OPENAI_MODEL", "gpt-6.1-terra"
	case "gemini":
		keySetting, modelSetting, defaultModel = "GEMINI_API_KEY", "GEMINI_MODEL", "gemini-4-neon"
	default:
		return Ideas{}, errors.New("TINKERBIN_IDEAS_PROVIDER has an unsupported value")
	}
	cfg.APIKey = strings.TrimSpace(getenv(keySetting))
	cfg.Model = valueOrDefault(strings.TrimSpace(getenv(modelSetting)), defaultModel)
	if cfg.APIKey == "" {
		cfg.MissingSetting = keySetting
	}
	return cfg, nil
}
