package ideas

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/joshua-figueroa/tinkerbin/internal/settings"
)

type hostedProviderKey struct{}

func WithHostedProvider(ctx context.Context, input settings.AIInput) context.Context {
	return context.WithValue(ctx, hostedProviderKey{}, input)
}

type HostedProviderSource struct{}

func (HostedProviderSource) ActiveProvider(ctx context.Context) (settings.ActiveProvider, error) {
	input, ok := ctx.Value(hostedProviderKey{}).(settings.AIInput)
	if !ok {
		return settings.ActiveProvider{}, nil
	}
	return input.ActiveForRequest()
}

func HostedRequest(ctx context.Context) bool {
	_, ok := ctx.Value(hostedProviderKey{}).(settings.AIInput)
	return ok
}

var hostedTransport = &http.Transport{
	DialContext:            (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
	DisableKeepAlives:      true,
	TLSHandshakeTimeout:    5 * time.Second,
	ResponseHeaderTimeout:  40 * time.Second,
	MaxResponseHeaderBytes: 64 << 10,
}

type boundedProviderTransport struct{ host string }

func (transport boundedProviderTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Scheme != "https" || r.URL.Host != transport.host || r.URL.User != nil || r.Method != http.MethodPost ||
		r.ContentLength <= 0 || r.ContentLength > 2<<20 || !transport.allowedPath(r.URL.Path) {
		if r.Body != nil {
			_ = r.Body.Close()
		}
		return nil, errors.New("provider request outside hosted bounds")
	}
	response, err := hostedTransport.RoundTrip(r)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		// Carry only the status and a known key-rejection category through the SDK.
		status := response.StatusCode
		if transport.host == "generativelanguage.googleapis.com" && status == 400 && geminiInvalidKey(response.Body) {
			status = 401
		}
		body := []byte(`{"error":{"code":` + fmt.Sprint(status) + `,"message":"Provider request rejected"}}`)
		response.StatusCode = status
		response.Body = io.NopCloser(bytes.NewReader(body))
		response.ContentLength = int64(len(body))
		return response, nil
	}
	const maximum = 4 << 20
	body, err := io.ReadAll(io.LimitReader(response.Body, maximum+1))
	if err != nil || len(body) > maximum {
		return nil, errors.New("provider response outside hosted bounds")
	}
	response.Body = io.NopCloser(bytes.NewReader(body))
	response.ContentLength = int64(len(body))
	return response, nil
}

func providerClientFor(ctx context.Context, host string) *http.Client {
	client := providerHTTPClient()
	if HostedRequest(ctx) {
		client.Timeout = 45 * time.Second
		client.Transport = boundedProviderTransport{host: host}
	}
	return client
}

func geminiInvalidKey(body io.Reader) bool {
	var result struct {
		Error struct {
			Details []struct {
				Reason string `json:"reason"`
			} `json:"details"`
		} `json:"error"`
	}
	if json.NewDecoder(io.LimitReader(body, 64<<10)).Decode(&result) != nil {
		return false
	}
	for _, detail := range result.Error.Details {
		if detail.Reason == "API_KEY_INVALID" {
			return true
		}
	}
	return false
}

func (transport boundedProviderTransport) allowedPath(path string) bool {
	switch transport.host {
	case "api.anthropic.com":
		return path == "/v1/messages"
	case "api.openai.com":
		return path == "/v1/responses"
	case "generativelanguage.googleapis.com":
		model, exists := strings.CutPrefix(path, "/v1beta/models/")
		model, valid := strings.CutSuffix(model, ":generateContent")
		return exists && valid && model != "" && !strings.Contains(model, "/")
	default:
		return false
	}
}
