package ideas

import (
	"context"
	"encoding/json"
)

type fakeAdapter struct{}

func (fakeAdapter) generate(_ context.Context, request providerRequest) (string, error) {
	var data Input
	if err := json.Unmarshal([]byte(request.data), &data); err != nil {
		return "", ErrUnusableResponse
	}
	if data.MaxExtraParts > 0 {
		return `{"ideas":[{"title":"Make a component reference card","description":"Mount the component on a labeled card for quick identification at your bench.","difficulty":"beginner","owned_parts":[{"ref":"p1","quantity":1}],"purchases":[{"name":"Blank index card","quantity":1}]}]}`, nil
	}
	return `{"ideas":[{"title":"Identify a component","description":"Inspect the component markings and match them to the pinout in its datasheet.","difficulty":"beginner","owned_parts":[{"ref":"p1","quantity":1}],"purchases":[]}]}`, nil
}
