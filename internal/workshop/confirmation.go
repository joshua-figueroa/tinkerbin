package workshop

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strings"
	"time"

	"github.com/google/uuid"
)

type Confirmation struct {
	Action        string            `json:"action"`
	Destination   Metadata          `json:"destination"`
	Fresh         bool              `json:"fresh"`
	CookieContext string            `json:"cookie_context,omitempty"`
	Nonce         uuid.UUID         `json:"nonce"`
	Hash          [sha256.Size]byte `json:"hash"`
	Expires       time.Time         `json:"expires"`
}

type Confirmations struct {
	key [32]byte
}

func NewConfirmations() (Confirmations, error) {
	var c Confirmations
	_, err := rand.Read(c.key[:])
	return c, err
}

func (c Confirmations) Issue(action string, metadata Metadata, session Session, digest [32]byte) (string, error) {
	nonce, err := uuid.NewRandom()
	if err != nil {
		return "", err
	}
	confirmation := Confirmation{Action: action, Destination: metadata, Fresh: !metadata.Active,
		Nonce: nonce, Hash: digest, Expires: time.Now().UTC().Add(15 * time.Minute)}
	if confirmation.Fresh {
		confirmation.CookieContext = c.bindCookie(session)
	}
	payload, err := json.Marshal(confirmation)
	if err != nil {
		return "", err
	}
	signature := hmac.New(sha256.New, c.key[:])
	_, _ = signature.Write(payload)
	return base64.RawURLEncoding.EncodeToString(payload) + "." + base64.RawURLEncoding.EncodeToString(signature.Sum(nil)), nil
}

func (c Confirmations) Check(token, action string, digest [32]byte, session Session) (Confirmation, error) {
	if len(token) > 4096 {
		return Confirmation{}, ErrChanged
	}
	encoded, signed, ok := strings.Cut(token, ".")
	if !ok {
		return Confirmation{}, ErrChanged
	}
	payload, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return Confirmation{}, ErrChanged
	}
	proof, err := base64.RawURLEncoding.DecodeString(signed)
	if err != nil {
		return Confirmation{}, ErrChanged
	}
	signature := hmac.New(sha256.New, c.key[:])
	_, _ = signature.Write(payload)
	var confirmation Confirmation
	if !hmac.Equal(proof, signature.Sum(nil)) || json.Unmarshal(payload, &confirmation) != nil ||
		confirmation.Action != action || confirmation.Hash != digest || !time.Now().Before(confirmation.Expires) {
		return Confirmation{}, ErrChanged
	}
	if confirmation.Fresh {
		if !hmac.Equal([]byte(confirmation.CookieContext), []byte(c.bindCookie(session))) {
			return Confirmation{}, ErrChanged
		}
		confirmation.CookieContext = session.cookieContext
	}
	return confirmation, nil
}

func (c Confirmations) bindCookie(session Session) string {
	binding := hmac.New(sha256.New, c.key[:])
	_, _ = binding.Write([]byte("fresh workshop cookie: " + session.cookieContext))
	return base64.RawURLEncoding.EncodeToString(binding.Sum(nil))
}
