package httpapi

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"

	"github.com/joshua-figueroa/tinkerbin/internal/workshop"
)

func TestHostedOrigins(t *testing.T) {
	const secondOrigin = "https://second.example"
	app, err := NewWorkspace(workshop.Store{Hosted: true}, []string{workshopTestOrigin, secondOrigin}, "https://source.example/tinkerbin",
		netip.MustParsePrefix("127.0.0.1/32"), workshop.HostedFileBytes, t.TempDir(), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	handler := app.wrap(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))

	tests := []struct {
		name, method string
		origins      []string
		want         int
	}{
		{"first origin writes", http.MethodPost, []string{workshopTestOrigin}, http.StatusNoContent},
		{"second origin writes", http.MethodPost, []string{secondOrigin}, http.StatusNoContent},
		{"second origin reads", http.MethodGet, []string{secondOrigin}, http.StatusNoContent},
		{"read without an origin", http.MethodGet, nil, http.StatusNoContent},
		{"unknown origin writes", http.MethodPost, []string{"https://other.example"}, http.StatusForbidden},
		{"unknown origin reads", http.MethodGet, []string{"https://other.example"}, http.StatusForbidden},
		{"write without an origin", http.MethodPost, nil, http.StatusForbidden},
		{"both origins at once", http.MethodPost, []string{workshopTestOrigin, secondOrigin}, http.StatusForbidden},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			r := httptest.NewRequestWithContext(t.Context(), test.method, "/api/workshop", nil)
			r.Header.Set(workshopClient, "1")
			for _, origin := range test.origins {
				r.Header.Add("Origin", origin)
			}
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != test.want {
				t.Errorf("status = %d, want %d; body=%s", w.Code, test.want, w.Body.String())
			}
		})
	}
}
