package config

import (
	"fmt"
	"log/slog"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/joshua-figueroa/tinkerbin/internal/logging"
)

type Config struct {
	Mode              string
	FlyIngress        bool
	Origins           []string
	SourceURL         string
	Proxy             netip.Prefix
	HTTPFileBytes     int64
	ExportTimeout     time.Duration
	LocalFileBytes    int64
	LocalScratchBytes int64
	LocalTimeout      time.Duration
	ScratchDirectory  string
	ReadOnly          bool
	ListenAddress     string
	DatabaseURL       string
	VisionAddress     string
	LogFormat         logging.Format
	LogLevel          slog.Level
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
	cfg.Mode = valueOrDefault(getenv("TINKERBIN_MODE"), SelfHosted)
	flyIngress := getenv("TINKERBIN_FLY_INGRESS")
	if flyIngress != "" && flyIngress != "true" && flyIngress != "false" {
		return Config{}, fmt.Errorf("TINKERBIN_FLY_INGRESS must be true or false")
	}
	cfg.FlyIngress = flyIngress == "true"
	cfg.ScratchDirectory = getenv("TINKERBIN_SCRATCH_DIR")
	cfg.ReadOnly = getenv("TINKERBIN_WORKSHOP_READ_ONLY") == "true"
	var err error
	if cfg.HTTPFileBytes, err = positiveInt(getenv, "TINKERBIN_HTTP_FILE_BYTES", 256<<20, 1<<30); err != nil {
		return Config{}, err
	}
	if cfg.LocalFileBytes, err = positiveInt(getenv, "TINKERBIN_LOCAL_FILE_BYTES", 8<<30, 1<<40); err != nil {
		return Config{}, err
	}
	if cfg.LocalScratchBytes, err = positiveInt(getenv, "TINKERBIN_LOCAL_SCRATCH_BYTES", 24<<30, 1<<40); err != nil {
		return Config{}, err
	}
	if cfg.LocalTimeout, err = duration(getenv, "TINKERBIN_LOCAL_TIMEOUT", 2*time.Hour); err != nil {
		return Config{}, err
	}
	if cfg.ExportTimeout, err = duration(getenv, "TINKERBIN_EXPORT_TIMEOUT", 60*time.Second); err != nil {
		return Config{}, err
	}
	switch cfg.Mode {
	case SelfHosted:
	case Hosted:
		cfg.HTTPFileBytes = 16 << 20
		cfg.ExportTimeout = 60 * time.Second
		cfg.VisionAddress = ""
		cfg.SourceURL = getenv("TINKERBIN_SOURCE_URL")
		if cfg.Origins, err = httpsOrigins(getenv("TINKERBIN_HOSTED_ORIGIN")); err != nil {
			return Config{}, err
		}
		if cfg.SourceURL != "" {
			source, err := url.Parse(cfg.SourceURL)
			if err != nil || source.Scheme != "https" || source.Hostname() == "" || source.User != nil {
				return Config{}, fmt.Errorf("TINKERBIN_SOURCE_URL must be an HTTPS URL")
			}
		}
		if proxy := getenv("TINKERBIN_TRUSTED_PROXY"); proxy != "" {
			cfg.Proxy, err = netip.ParsePrefix(proxy)
			if err != nil || cfg.Proxy.Bits() != cfg.Proxy.Addr().BitLen() {
				return Config{}, fmt.Errorf("TINKERBIN_TRUSTED_PROXY must identify one proxy address")
			}
		}
	default:
		return Config{}, fmt.Errorf("TINKERBIN_MODE must be self_hosted or hosted")
	}
	if cfg.FlyIngress {
		if cfg.Mode != Hosted {
			return Config{}, fmt.Errorf("TINKERBIN_FLY_INGRESS requires TINKERBIN_MODE=hosted")
		}
		if cfg.ListenAddress != "0.0.0.0:8080" {
			return Config{}, fmt.Errorf("TINKERBIN_LISTEN_ADDR must be 0.0.0.0:8080 with Fly ingress enabled")
		}
		if cfg.Proxy.IsValid() {
			return Config{}, fmt.Errorf("TINKERBIN_TRUSTED_PROXY cannot be set with Fly ingress enabled")
		}
	}
	return cfg, nil
}

func httpsOrigins(list string) ([]string, error) {
	if list == "" {
		return nil, nil
	}
	var origins []string
	for value := range strings.SplitSeq(list, ",") {
		value = strings.TrimSpace(value)
		origin, err := url.Parse(value)
		if err != nil || origin.Scheme != "https" || origin.Hostname() == "" || origin.User != nil || value != "https://"+origin.Host {
			return nil, fmt.Errorf("TINKERBIN_HOSTED_ORIGIN must be one or more canonical HTTPS origins separated by commas")
		}
		origins = append(origins, value)
	}
	return origins, nil
}

func valueOrDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

const (
	SelfHosted = "self_hosted"
	Hosted     = "hosted"
)

func positiveInt(getenv func(string) string, name string, fallback, ceiling int64) (int64, error) {
	if getenv(name) == "" {
		return fallback, nil
	}
	value, err := strconv.ParseInt(getenv(name), 10, 64)
	if err != nil || value < 1 || value > ceiling {
		return 0, fmt.Errorf("%s must be a positive byte limit at most %d", name, ceiling)
	}
	return value, nil
}

func duration(getenv func(string) string, name string, fallback time.Duration) (time.Duration, error) {
	if strings.TrimSpace(getenv(name)) == "" {
		return fallback, nil
	}
	value, err := time.ParseDuration(getenv(name))
	if err != nil || value < time.Second || value > 24*time.Hour {
		return 0, fmt.Errorf("%s must be between one second and 24 hours", name)
	}
	return value, nil
}
