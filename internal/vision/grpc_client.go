package vision

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"connectrpc.com/connect"
	visionv1 "github.com/joshua-figueroa/tinkerbin/internal/gen/tinkerbin/vision/v1"
	"github.com/joshua-figueroa/tinkerbin/internal/gen/tinkerbin/vision/v1/visionv1connect"
)

type grpcClient struct {
	client visionv1connect.VisionServiceClient
}

func NewGRPCClient(address string) Client {
	protocols := new(http.Protocols)
	protocols.SetUnencryptedHTTP2(true)
	transport := &http.Transport{Protocols: protocols}
	httpClient := &http.Client{Transport: transport}
	client := visionv1connect.NewVisionServiceClient(
		httpClient,
		"http://"+address,
		connect.WithGRPC(),
	)
	return &grpcClient{client: client}
}

func (client *grpcClient) Status(ctx context.Context) Status {
	statusContext, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	response, err := client.client.GetStatus(statusContext, connect.NewRequest(&visionv1.GetStatusRequest{}))
	if err != nil {
		slog.DebugContext(ctx, "vision service unavailable", "error", err)
		return Status{}
	}
	if !response.Msg.Ready {
		return Status{}
	}
	return Status{Available: true, Version: response.Msg.Version}
}

func (client *grpcClient) IdentifyImage(ctx context.Context, image []byte, mimeType string) ([]Detection, error) {
	response, err := client.client.IdentifyImage(ctx, connect.NewRequest(&visionv1.IdentifyImageRequest{
		Image:    image,
		MimeType: mimeType,
	}))
	if err != nil {
		var connectError *connect.Error
		if errors.As(err, &connectError) && (connectError.Code() == connect.CodeUnavailable || connectError.Code() == connect.CodeDeadlineExceeded) {
			return nil, ErrUnavailable
		}
		return nil, fmt.Errorf("identify image: %w", err)
	}
	detections := make([]Detection, 0, len(response.Msg.Detections))
	for _, detection := range response.Msg.Detections {
		var box BoundingBox
		if detection.Box != nil {
			box = BoundingBox{
				X:      detection.Box.X,
				Y:      detection.Box.Y,
				Width:  detection.Box.Width,
				Height: detection.Box.Height,
			}
		}
		detections = append(detections, Detection{
			Label:      detection.Label,
			Confidence: detection.Confidence,
			Box:        box,
		})
	}
	return detections, nil
}

var _ Client = (*grpcClient)(nil)
