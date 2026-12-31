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

	"github.com/jackc/pgx/v5/pgxpool"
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
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
	"github.com/joshua-figueroa/tinkerbin/web"
)

// fritzingPartsDirectory is where `make fritzing-parts` puts Fritzing's part library, relative to the
// folder the server runs in. It may not exist.
const fritzingPartsDirectory = "data/fritzing-parts"

// hostedExpiryInterval lets a scale-to-zero database sleep between sweeps, and a sweep an hour still
// removes workshops as fast as the app admits them.
const hostedExpiryInterval = time.Hour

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
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "workshop":
			return runWorkshopCommand(cfg, os.Args[2:])
		case "hosted":
			return runHostedCommand(cfg, os.Args[2:])
		default:
			return errors.New("unknown tinkerbin command")
		}
	}
	slog.Info("server starting", "address", cfg.ListenAddress, "log_level", cfg.LogLevel, "vision_address", cfg.VisionAddress)
	startupContext, cancelStartup := context.WithTimeout(context.Background(), 10*time.Second)
	open := database.Open
	hosted := cfg.Mode == config.Hosted
	if hosted {
		open = func(ctx context.Context, url string) (*pgxpool.Pool, error) {
			return database.OpenHosted(ctx, url, "serve")
		}
	}
	pool, err := open(startupContext, cfg.DatabaseURL)
	cancelStartup()
	if err != nil {
		return err
	}
	defer pool.Close()
	if hosted {
		check, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		err := database.VerifyHosted(check, pool, false)
		cancel()
		if err != nil {
			return err
		}
	} else if err := database.Migrate(context.Background(), pool); err != nil {
		return err
	}
	workspace, err := httpapi.NewWorkspaceWithFlyIngress(workshop.Store{Pool: pool, Hosted: hosted, ReadOnly: cfg.ReadOnly},
		cfg.Origin, cfg.SourceURL, cfg.Proxy, cfg.HTTPFileBytes, cfg.ScratchDirectory, cfg.ExportTimeout, cfg.FlyIngress)
	if err != nil {
		return err
	}
	visionClient := vision.NewUnavailableClient()
	if cfg.VisionAddress != "" {
		visionClient = vision.NewGRPCClient(cfg.VisionAddress)
	}

	repository := inventory.NewPostgresRepository(pool)
	var settingsRepository settings.Repository
	var provider ideas.ProviderSource
	var drawingDrafter drawingdraft.Drafter
	if hosted {
		provider = ideas.HostedProviderSource{}
	} else {
		persisted := settings.NewPostgresRepository(pool)
		settingsRepository, provider = persisted, persisted
		drawingDrafter = drawingdraft.New(ideas.NewStructuredGenerator(provider), partdownload.New())
	}
	drawingRepository := drawings.NewPostgresRepository(pool)
	projectDrafter, err := projects.NewDrafter(ideas.NewStructuredGenerator(provider), drawingRepository)
	if err != nil {
		return err
	}
	server := &http.Server{
		Addr: cfg.ListenAddress,
		Handler: httpapi.NewRouter(httpapi.Dependencies{
			Database:      pool,
			Workshop:      workspace,
			Inventory:     repository,
			Ideas:         ideas.New(provider, httpapi.ScopedStock{StockReader: repository}),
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
		ReadTimeout:       2 * time.Minute,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
		ErrorLog:          slog.NewLogLogger(slog.Default().Handler(), slog.LevelError),
	}
	shutdownContext, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if cfg.CleanupDatabaseURL != "" {
		expirer := workshop.Expirer{DatabaseURL: cfg.CleanupDatabaseURL, Interval: hostedExpiryInterval}
		expiryStopped := make(chan struct{})
		go func() {
			defer close(expiryStopped)
			expirer.Run(shutdownContext)
		}()
		defer func() {
			stop()
			<-expiryStopped
		}()
	} else if hosted {
		slog.Info("this server does not remove expired workshops because TINKERBIN_CLEANUP_DATABASE_URL is not set")
	}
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
