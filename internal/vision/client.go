package vision

import (
	"context"
	"errors"
)

type BoundingBox struct {
	X      float32
	Y      float32
	Width  float32
	Height float32
}

type Detection struct {
	Label      string
	Confidence float32
	Box        BoundingBox
}

type Status struct {
	Available bool
	Version   string
}

var ErrUnavailable = errors.New("vision service unavailable")

type Client interface {
	Status(ctx context.Context) Status
	IdentifyImage(ctx context.Context, image []byte, mimeType string) ([]Detection, error)
}

type unavailableClient struct{}

func NewUnavailableClient() Client { return unavailableClient{} }

func (unavailableClient) Status(context.Context) Status { return Status{} }

func (unavailableClient) IdentifyImage(context.Context, []byte, string) ([]Detection, error) {
	return nil, ErrUnavailable
}
