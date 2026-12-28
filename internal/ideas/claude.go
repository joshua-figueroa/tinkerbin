package ideas

import (
	"context"
	"net/http"
	"strings"

	"github.com/anthropics/anthropic-sdk-go"
	"github.com/anthropics/anthropic-sdk-go/option"
)

type claudeAdapter struct {
	messages anthropic.MessageService
	model    anthropic.Model
}

func newClaude(key, model, baseURL string, httpClient *http.Client) adapter {
	client := anthropic.NewClient(
		option.WithoutEnvironmentDefaults(),
		option.WithAPIKey(key),
		option.WithBaseURL(baseURL),
		option.WithHTTPClient(httpClient),
		option.WithMaxRetries(0),
	)
	return claudeAdapter{messages: client.Messages, model: anthropic.Model(model)}
}

func (a claudeAdapter) generate(ctx context.Context, request providerRequest) (string, error) {
	var response *http.Response
	message, err := a.messages.New(ctx, anthropic.MessageNewParams{
		Model:     a.model,
		MaxTokens: int64(request.outputTokens),
		System:    []anthropic.TextBlockParam{{Text: request.instructions}},
		Messages:  []anthropic.MessageParam{anthropic.NewUserMessage(anthropic.NewTextBlock(request.data))},
		OutputConfig: anthropic.OutputConfigParam{
			Format: anthropic.JSONOutputFormatParam{Schema: request.schema},
		},
	}, option.WithResponseInto(&response))
	status := responseStatus(response)
	if err != nil || status < 200 || status >= 300 {
		return "", classifyFailure(ctx, err, status)
	}
	switch message.StopReason {
	case anthropic.StopReasonRefusal:
		return "", ErrRefusedResponse
	case anthropic.StopReasonMaxTokens, anthropic.StopReasonPauseTurn, anthropic.StopReasonModelContextWindowExceeded:
		return "", ErrIncompleteResponse
	case anthropic.StopReasonEndTurn:
	default:
		return "", ErrUnusableResponse
	}
	var text strings.Builder
	for _, block := range message.Content {
		if block.Type == "text" {
			text.WriteString(block.Text)
		}
	}
	if text.Len() == 0 {
		return "", ErrUnusableResponse
	}
	return text.String(), nil
}
