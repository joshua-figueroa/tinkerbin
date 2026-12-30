package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/joshua-figueroa/tinkerbin/internal/config"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

func runWorkshopCommand(cfg config.Config, args []string) error {
	usage := errors.New("use tinkerbin workshop backup --output PATH or tinkerbin workshop restore --input PATH")
	if len(args) < 1 {
		return usage
	}
	if cfg.Mode != config.SelfHosted {
		return errors.New("local workshop transfers need self-hosted mode")
	}
	command := args[0]
	flags := flag.NewFlagSet(command, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	var path *string
	switch command {
	case "backup":
		path = flags.String("output", "", "path to the new saved copy")
	case "restore":
		path = flags.String("input", "", "path to a previously saved copy")
	default:
		return usage
	}
	if err := flags.Parse(args[1:]); err != nil || flags.NArg() != 0 || *path == "" {
		return usage
	}
	signalContext, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(signalContext, cfg.LocalTimeout)
	defer cancel()
	pool, err := database.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	transfer := workshop.LocalTransfer{Store: workshop.Store{Pool: pool}, FileBytes: cfg.LocalFileBytes,
		ScratchBytes: cfg.LocalScratchBytes, ScratchDirectory: cfg.ScratchDirectory, Input: os.Stdin, Output: os.Stdout}
	if command == "backup" {
		return transfer.Backup(ctx, *path)
	}
	return transfer.Restore(ctx, *path)
}

func runHostedCommand(cfg config.Config, args []string) error {
	if cfg.Mode != config.Hosted || len(args) != 1 {
		return errors.New("use hosted mode with tinkerbin hosted migrate, expire or ready")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	switch args[0] {
	case "ready":
		client := http.Client{Timeout: 3 * time.Second}
		response, err := client.Get("http://127.0.0.1:8080/api/health")
		if err != nil {
			return errors.New("hosted application is not ready")
		}
		_ = response.Body.Close()
		if response.StatusCode != http.StatusOK {
			return errors.New("hosted application is not ready")
		}
		return nil
	case "migrate":
		ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
		defer cancel()
		pool, err := database.OpenHosted(ctx, cfg.DatabaseURL, "migrate")
		if err != nil {
			return err
		}
		defer pool.Close()
		return database.MigrateHosted(ctx, pool)
	case "expire":
		pool, err := database.OpenHosted(ctx, cfg.DatabaseURL, "expire")
		if err != nil {
			return err
		}
		defer pool.Close()
		if err := database.VerifyHosted(ctx, pool, true); err != nil {
			return err
		}
		tick := time.NewTicker(15 * time.Minute)
		defer tick.Stop()
		for {
			var count, overdue, slots int64
			sweep, cancel := context.WithTimeout(ctx, 15*time.Second)
			err := pool.QueryRow(sweep, "select purged, overdue_seconds, remaining_slots from public.tinkerbin_purge()").Scan(&count, &overdue, &slots)
			cancel()
			if err != nil && ctx.Err() == nil {
				slog.Warn("hosted workshop expiry sweep failed", "category", fmt.Sprintf("%T", err))
			} else if ctx.Err() == nil {
				slog.Info("hosted workshop expiry sweep completed", "purged", count, "oldest_overdue_seconds", overdue, "remaining_slots", slots)
			}
			select {
			case <-ctx.Done():
				return nil
			case <-tick.C:
			}
		}
	default:
		return errors.New("unknown hosted command")
	}
}
