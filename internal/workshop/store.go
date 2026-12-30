package workshop

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joshua-figueroa/tinkerbin/internal/database"
)

var (
	ErrUnavailable = errors.New("workshop session is unavailable")
	ErrChanged     = errors.New("workshop changed")
	ErrCapacity    = errors.New("trial capacity reached")
	ErrTooLarge    = errors.New("workshop exceeds the file size limit")
	ErrQuota       = errors.New("workshop storage limit reached")
	ErrReadOnly    = errors.New("workshop writes are temporarily suspended")
)

const HostedFileBytes = 16 << 20
const SessionLifetime = 14 * 24 * time.Hour

type Metadata struct {
	Mode         string     `json:"mode"`
	Active       bool       `json:"active"`
	ID           uuid.UUID  `json:"id,omitzero"`
	Generation   int64      `json:"generation"`
	Revision     int64      `json:"revision"`
	Samples      bool       `json:"started_with_samples"`
	ExpiresAt    *time.Time `json:"expires_at,omitempty"`
	SourceURL    string     `json:"source_url,omitempty"`
	encodedBytes int64
}

func (m Metadata) Scope() string {
	if !m.Active {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString([]byte(m.ID.String() + ":" + strconv.FormatInt(m.Generation, 10)))
}

func (m Metadata) sameDestination(other Metadata) bool {
	return m.Active && other.Active && m.ID == other.ID && m.Generation == other.Generation && m.Revision == other.Revision
}

type Session struct {
	digest        []byte
	cookieContext string
}

func PresentedSession(cookie string) Session {
	if cookie == "" {
		return Session{}
	}
	digest := sha256.Sum256([]byte(cookie))
	session := Session{cookieContext: base64.RawURLEncoding.EncodeToString(digest[:])}
	contents, err := base64.RawURLEncoding.DecodeString(cookie)
	if err == nil && len(contents) == 32 && base64.RawURLEncoding.EncodeToString(contents) == cookie {
		session.digest = digest[:]
	}
	return session
}

type Store struct {
	Pool     *pgxpool.Pool
	Hosted   bool
	ReadOnly bool
}

func (store Store) Metadata(ctx context.Context, session Session) (Metadata, error) {
	metadata, err := store.Run(ctx, session, "", false, nil)
	if errors.Is(err, ErrUnavailable) {
		return Metadata{Mode: "hosted"}, nil
	}
	return metadata, err
}

func (store Store) mode() string {
	if store.Hosted {
		return "hosted"
	}
	return "self_hosted"
}

const metadataColumns = "id, started_with_samples, expires_at, revision, generation, encoded_bytes"

func (store Store) scan(row pgx.Row) (Metadata, error) {
	metadata := Metadata{Active: true, Mode: store.mode()}
	err := row.Scan(&metadata.ID, &metadata.Samples, &metadata.ExpiresAt, &metadata.Revision, &metadata.Generation, &metadata.encodedBytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return Metadata{}, ErrUnavailable
	}
	var pgError *pgconn.PgError
	if errors.As(err, &pgError) && pgError.Code == "P7501" {
		return Metadata{}, ErrCapacity
	}
	return metadata, err
}

func (store Store) resolve(ctx context.Context, tx pgx.Tx, session Session, write bool) (Metadata, error) {
	if store.Hosted {
		return store.scan(tx.QueryRow(ctx, "select "+metadataColumns+" from public.tinkerbin_session($1,$2)", session.digest, write))
	}
	lock := " for share"
	if write {
		lock = " for update"
	}
	return store.scan(tx.QueryRow(ctx, "select "+metadataColumns+" from public.workshops where id = "+
		"(select permanent_id from public.workshop_installation where mode = 'self_hosted')"+lock))
}

type Work func(context.Context, pgx.Tx, Metadata) error

func (store Store) Run(ctx context.Context, session Session, expected string, write bool, work Work) (Metadata, error) {
	return store.transaction(ctx, func(ctx context.Context, tx pgx.Tx) (Metadata, error) {
		meta, err := store.resolve(ctx, tx, session, write)
		if err != nil {
			return Metadata{}, err
		}
		if expected != "" && expected != meta.Scope() {
			return Metadata{}, ErrChanged
		}
		if err := bind(ctx, tx, meta); err != nil {
			return Metadata{}, err
		}
		if work == nil {
			return meta, nil
		}
		if err := work(database.WithTransaction(ctx, tx), tx, meta); err != nil {
			return Metadata{}, err
		}
		if write {
			return store.written(ctx, tx, meta, false)
		}
		return meta, nil
	})
}

func (store Store) transaction(ctx context.Context, work func(context.Context, pgx.Tx) (Metadata, error)) (Metadata, error) {
	acquireContext := ctx
	var cancel context.CancelFunc
	if store.Hosted {
		acquireContext, cancel = context.WithTimeout(ctx, 5*time.Second)
	}
	conn, err := store.Pool.Acquire(acquireContext)
	if cancel != nil {
		cancel()
	}
	if err != nil {
		return Metadata{}, err
	}
	defer conn.Release()
	tx, err := conn.Begin(ctx)
	if err != nil {
		return Metadata{}, err
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()
		if err := tx.Rollback(cleanup); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			_ = conn.Conn().Close(cleanup)
		}
	}()
	result, err := work(ctx, tx)
	if err != nil {
		return Metadata{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Metadata{}, fmt.Errorf("commit workshop transaction: %w", err)
	}
	return result, nil
}

func bind(ctx context.Context, tx pgx.Tx, meta Metadata) error {
	track := "off"
	if meta.Mode == "hosted" {
		track = "on"
	}
	_, err := tx.Exec(ctx, "select set_config('tinkerbin.workshop_id', $1, true), set_config('TimeZone', 'UTC', true), set_config('tinkerbin.track_content', $2, true)", meta.ID.String(), track)
	return err
}

func (store Store) written(ctx context.Context, tx pgx.Tx, before Metadata, replacement bool) (Metadata, error) {
	var size *int64
	if store.Hosted {
		measured, changed, err := measure(ctx, tx)
		if err != nil {
			return Metadata{}, err
		}
		if store.ReadOnly && measured > before.encodedBytes {
			return Metadata{}, ErrReadOnly
		}
		if !changed && !replacement && before.Revision > 0 {
			return before, nil
		}
		size = &measured
	}
	return store.scan(tx.QueryRow(ctx, "select "+metadataColumns+" from public.tinkerbin_written($1,$2)", replacement, size))
}

func (store Store) Visit(ctx context.Context, session Session, expected string) (Metadata, error) {
	if !store.Hosted || expected == "" {
		return Metadata{}, ErrUnavailable
	}
	return store.transaction(ctx, func(ctx context.Context, tx pgx.Tx) (Metadata, error) {
		destination, err := store.resolve(ctx, tx, session, true)
		if err != nil {
			return Metadata{}, err
		}
		if destination.Scope() != expected {
			return Metadata{}, ErrChanged
		}
		return store.scan(tx.QueryRow(ctx, "select "+metadataColumns+" from public.tinkerbin_visit($1)", session.digest))
	})
}

func (store Store) Admit(ctx context.Context, session Session, samples bool, confirmation *Confirmation, work Work) (Metadata, string, error) {
	var token string
	if !store.Hosted {
		return Metadata{}, "", ErrUnavailable
	}
	if confirmation != nil && (!confirmation.Fresh || confirmation.CookieContext != session.cookieContext) {
		return Metadata{}, "", ErrChanged
	}
	result, err := store.transaction(ctx, func(ctx context.Context, tx pgx.Tx) (Metadata, error) {
		// Rechecking inside the admission function serializes fresh opens and starts.
		if store.ReadOnly {
			live, err := store.resolve(ctx, tx, session, true)
			if err == nil && confirmation == nil {
				return live, nil
			}
			if err == nil {
				return Metadata{}, ErrChanged
			}
			if !errors.Is(err, ErrUnavailable) {
				return Metadata{}, err
			}
			return Metadata{}, ErrReadOnly
		}
		var raw [32]byte
		if _, err := rand.Read(raw[:]); err != nil {
			return Metadata{}, err
		}
		proposed := base64.RawURLEncoding.EncodeToString(raw[:])
		newSession := PresentedSession(proposed)
		var nonce *uuid.UUID
		var expiry *time.Time
		if confirmation != nil {
			nonce, expiry = &confirmation.Nonce, &confirmation.Expires
		}
		meta, err := store.scan(tx.QueryRow(ctx, "select "+metadataColumns+" from public.tinkerbin_admit($1,$2,$3,$4,$5)",
			session.digest, newSession.digest, samples, nonce, expiry))
		if errors.Is(err, ErrUnavailable) && confirmation != nil {
			return Metadata{}, ErrChanged
		}
		if err != nil {
			return Metadata{}, err
		}
		if live, err := store.resolve(ctx, tx, newSession, true); errors.Is(err, ErrUnavailable) {
			return meta, nil
		} else if err != nil || live.ID != meta.ID {
			return Metadata{}, errors.New("could not resolve newly admitted workshop")
		}
		if err := bind(ctx, tx, meta); err != nil {
			return Metadata{}, err
		}
		if err := work(database.WithTransaction(ctx, tx), tx, meta); err != nil {
			return Metadata{}, err
		}
		token = proposed
		return store.written(ctx, tx, meta, false)
	})
	if err != nil {
		return Metadata{}, "", err
	}
	return result, token, nil
}

func (store Store) Replace(ctx context.Context, session Session, confirmation Confirmation, work Work) (Metadata, error) {
	return store.transaction(ctx, func(ctx context.Context, tx pgx.Tx) (Metadata, error) {
		meta, err := store.resolve(ctx, tx, session, true)
		if errors.Is(err, ErrUnavailable) {
			return Metadata{}, ErrChanged
		}
		if err != nil {
			return Metadata{}, err
		}
		if !meta.sameDestination(confirmation.Destination) || (!confirmation.Expires.IsZero() && !time.Now().Before(confirmation.Expires)) {
			return Metadata{}, ErrChanged
		}
		if confirmation.Action == "clear" && (!store.Hosted || !meta.Samples) {
			return Metadata{}, ErrChanged
		}
		if err := bind(ctx, tx, meta); err != nil {
			return Metadata{}, err
		}
		if _, err := tx.Exec(ctx, `
            delete from public.projects;
            delete from public.components;
            delete from public.idea_generations;`); err != nil {
			return Metadata{}, err
		}
		if work != nil {
			if err := work(database.WithTransaction(ctx, tx), tx, meta); err != nil {
				return Metadata{}, err
			}
		}
		return store.written(ctx, tx, meta, true)
	})
}
