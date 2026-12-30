package workshop

import (
	"bufio"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
)

type LocalTransfer struct {
	Store            Store
	FileBytes        int64
	ScratchBytes     int64
	ScratchDirectory string
	Input            io.Reader
	Output           io.Writer
}

func (local LocalTransfer) lock(ctx context.Context) (func(), error) {
	if local.Store.Hosted {
		return nil, errors.New("local workshop transfers are self-hosted only")
	}
	if err := database.VerifySelfHosted(ctx, local.Store.Pool); err != nil {
		return nil, err
	}
	conn, err := local.Store.Pool.Acquire(ctx)
	if err != nil {
		return nil, err
	}
	const key = 700641800232
	var locked bool
	if err := conn.QueryRow(ctx, "select pg_try_advisory_lock($1)", int64(key)).Scan(&locked); err != nil || !locked {
		conn.Release()
		if err != nil {
			return nil, err
		}
		return nil, errors.New("a local workshop transfer is already running")
	}
	return func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()
		if _, err := conn.Exec(cleanup, "select pg_advisory_unlock($1)", int64(key)); err != nil {
			_ = conn.Conn().Close(cleanup)
		}
		conn.Release()
	}, nil
}

func (local LocalTransfer) Backup(ctx context.Context, output string) error {
	unlock, err := local.lock(ctx)
	if err != nil {
		return err
	}
	defer unlock()
	if _, err := os.Lstat(output); !errors.Is(err, os.ErrNotExist) {
		if err != nil {
			return err
		}
		return errors.New("the backup path already exists")
	}
	directory := filepath.Dir(output)
	partial, err := os.CreateTemp(directory, ".tinkerbin-backup-*.partial")
	if err != nil {
		return err
	}
	defer func() { _ = partial.Close(); _ = os.Remove(partial.Name()) }()
	stamp := time.Now().UTC()
	buffer := bufio.NewWriterSize(partial, 128<<10)
	_, err = local.Store.Run(ctx, Session{}, "", false, func(ctx context.Context, tx pgx.Tx, _ Metadata) error {
		_, err := WriteSnapshot(ctx, tx, buffer, stamp, local.FileBytes)
		return err
	})
	if err != nil {
		return err
	}
	if err := buffer.Flush(); err != nil {
		return err
	}
	if err := partial.Sync(); err != nil {
		return err
	}
	if err := partial.Close(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	dir, err := os.Open(directory)
	if err != nil {
		return err
	}
	defer func() { _ = dir.Close() }()
	if err := os.Link(partial.Name(), output); err != nil {
		return fmt.Errorf("publish workshop backup: %w", err)
	}
	if err := dir.Sync(); err != nil {
		return fmt.Errorf("sync backup directory after publication: %w", err)
	}
	_, err = fmt.Fprintln(local.Output, "Saved workshop to", output)
	return err
}

func (local LocalTransfer) Restore(ctx context.Context, input string) error {
	unlock, err := local.lock(ctx)
	if err != nil {
		return err
	}
	defer unlock()
	file, err := os.Open(input)
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()
	stat, err := file.Stat()
	if err != nil {
		return err
	}
	if !stat.Mode().IsRegular() {
		return errors.New("restore input must be a regular file")
	}
	if stat.Size() > local.FileBytes {
		return ErrTooLarge
	}
	stage, err := Parse(ctx, file, local.FileBytes, local.ScratchBytes, local.ScratchDirectory, false)
	if err != nil {
		return err
	}
	defer stage.Close()
	if err := file.Close(); err != nil {
		return err
	}
	dest, err := local.Store.Metadata(ctx, Session{})
	if err != nil {
		return err
	}
	summary := stage.Summary
	if _, err = fmt.Fprintf(local.Output,
		"Saved copy from %s\n%d components, %d drawings, %d projects, %d ideas\nSHA-256 %s\nDestination %s, generation %d, revision %d\nType RESTORE to replace the saved workshop content: ",
		summary.ExportedAt.Format(time.RFC3339), summary.Components, summary.Drawings, summary.Projects, summary.Ideas,
		hex.EncodeToString(stage.Digest[:]), dest.ID, dest.Generation, dest.Revision); err != nil {
		return err
	}
	answer := make(chan string, 1)
	go func() {
		line, _ := bufio.NewReader(io.LimitReader(local.Input, 64)).ReadString('\n')
		answer <- strings.TrimSpace(line)
	}()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case text := <-answer:
		if text != "RESTORE" {
			return errors.New("restore cancelled")
		}
	}
	_, err = local.Store.Replace(ctx, Session{}, Confirmation{Action: "import", Destination: dest, Hash: stage.Digest}, stage.Apply)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(local.Output, "Workshop restored.")
	return err
}
