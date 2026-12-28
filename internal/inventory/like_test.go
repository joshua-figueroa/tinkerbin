package inventory

import "testing"

func TestEscapeLikePattern(t *testing.T) {
	tests := []struct {
		input string
		want  string
	}{
		{input: "100%", want: `100\%`},
		{input: "LM_317", want: `LM\_317`},
		{input: `a\b`, want: `a\\b`},
	}
	for _, test := range tests {
		t.Run(test.input, func(t *testing.T) {
			if got := escapeLikePattern(test.input); got != test.want {
				t.Errorf("escapeLikePattern(%q) = %q, want %q", test.input, got, test.want)
			}
		})
	}
}
