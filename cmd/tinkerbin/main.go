package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/joshua-figueroa/tinkerbin/internal/config"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/drawingdraft"
	"github.com/joshua-figueroa/tinkerbin/internal/drawings"
	"github.com/joshua-figueroa/tinkerbin/internal/fritzing"
	"github.com/joshua-figueroa/tinkerbin/internal/httpapi"
	"github.com/joshua-figueroa/tinkerbin/internal/ideas"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/logging"
	"github.com/joshua-figueroa/tinkerbin/internal/partdownload"
	"github.com/joshua-figueroa/tinkerbin/internal/projects"
	"github.com/joshua-figueroa/tinkerbin/internal/settings"
	"github.com/joshua-figueroa/tinkerbin/internal/vision"
	"github.com/joshua-figueroa/tinkerbin/web"
)

// fritzingPartsDirectory is where `make fritzing-parts` puts Fritzing's part library, relative to the
// folder the server runs in. It may not exist.
const fritzingPartsDirectory = "data/fritzing-parts"

func main() {
	slog.SetDefault(logging.New(os.Stdout, logging.FormatJSON, slog.LevelInfo))
	if err := run(); err != nil {
		slog.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	slog.SetDefault(logging.New(os.Stdout, cfg.LogFormat, cfg.LogLevel))
	slog.Info("server starting", "address", cfg.ListenAddress, "log_level", cfg.LogLevel, "vision_address", cfg.VisionAddress)
	startupContext, cancelStartup := context.WithTimeout(context.Background(), 10*time.Second)
	pool, err := database.Open(startupContext, cfg.DatabaseURL)
	cancelStartup()
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := database.Migrate(context.Background(), pool); err != nil {
		return err
	}
	visionClient := vision.NewUnavailableClient()
	if cfg.VisionAddress != "" {
		visionClient = vision.NewGRPCClient(cfg.VisionAddress)
	}

	repository := inventory.NewPostgresRepository(pool)
	settingsRepository := settings.NewPostgresRepository(pool)
	drawingRepository := drawings.NewPostgresRepository(pool)
	drawingDrafter := drawingdraft.New(ideas.NewStructuredGenerator(settingsRepository), partdownload.New())
	projectDrafter, err := projects.NewDrafter(ideas.NewStructuredGenerator(settingsRepository), drawingRepository)
	if err != nil {
		return err
	}
	server := &http.Server{
		Addr: cfg.ListenAddress,
		Handler: httpapi.NewRouter(httpapi.Dependencies{
			Database:      pool,
			Inventory:     repository,
			Ideas:         ideas.New(settingsRepository, repository),
			IdeasHistory:  ideas.NewPostgresRepository(pool),
			Projects:      projects.NewPostgresRepository(pool),
			ProjectDrafts: projectDrafter,
			Settings:      settingsRepository,
			Drawings:      drawingRepository,
			PartLibrary:   fritzing.NewLibrary(fritzingPartsDirectory),
			DrawingDrafts: drawingDrafter,
			WebUI:         web.Handler(),
			Vision:        visionClient,
		}),
		ReadHeaderTimeout: 5 * time.Second,
		ErrorLog:          slog.NewLogLogger(slog.Default().Handler(), slog.LevelError),
	}
	shutdownContext, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	serverErrors := make(chan error, 1)
	go func() { serverErrors <- server.ListenAndServe() }()
	select {
	case err := <-serverErrors:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return fmt.Errorf("serve HTTP: %w", err)
	case <-shutdownContext.Done():
	}
	slog.Info("server shutting down")

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		return fmt.Errorf("shut down HTTP server: %w", err)
	}
	if err := <-serverErrors; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve HTTP: %w", err)
	}
	return nil
}
