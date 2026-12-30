package ideas

import (
	"context"
	"encoding/base64"
	"errors"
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
	content := []anthropic.ContentBlockParamUnion{anthropic.NewTextBlock(request.data)}
	for _, image := range request.images {
		content = append(content, anthropic.NewImageBlockBase64(image.MediaType, base64.StdEncoding.EncodeToString(image.Data)))
	}
	params := anthropic.MessageNewParams{
		Model:     a.model,
		MaxTokens: int64(request.outputTokens),
		System:    []anthropic.TextBlockParam{{Text: request.instructions}},
		Messages:  []anthropic.MessageParam{anthropic.NewUserMessage(content...)},
		OutputConfig: anthropic.OutputConfigParam{
			Format: anthropic.JSONOutputFormatParam{Schema: request.schema},
		},
	}
	if request.webResearch {
		return a.research(ctx, params, request.usage)
	}
	var response *http.Response
	message, err := a.messages.New(ctx, params, option.WithResponseInto(&response))
	status := responseStatus(response)
	if err != nil || status < 200 || status >= 300 {
		return "", classifyFailure(ctx, err, status)
	}
	request.usage.add(claudeUsage(message.Usage))
	if err := checkStopReason(message.StopReason); err != nil {
		return "", err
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

// These bound what one request can cost.
const (
	maxWebSearches     = 8
	maxWebFetches      = 8
	maxFetchedTokens   = 20_000
	maxResearchResumes = 4
)

// research lets Claude use Anthropic's own web search and page reading before it answers. The
// basic versions of both tools work with every Claude model that can be chosen in the settings.
func (a claudeAdapter) research(ctx context.Context, params anthropic.MessageNewParams, usage *tokenUsage) (string, error) {
	// Each search or page makes Claude read everything so far again. One marker is enough: with it,
	// the API caches every search result and page as well. On the instructions, it also lets the
	// next part within five minutes reuse them.
	params.System[len(params.System)-1].CacheControl = anthropic.NewCacheControlEphemeralParam()
	params.Tools = []anthropic.ToolUnionParam{
		{OfWebSearchTool20250305: &anthropic.WebSearchTool20250305Param{MaxUses: anthropic.Int(maxWebSearches)}},
		{OfWebFetchTool20250910: &anthropic.WebFetchTool20250910Param{
			MaxUses: anthropic.Int(maxWebFetches), MaxContentTokens: anthropic.Int(maxFetchedTokens),
		}},
	}
	for range maxResearchResumes + 1 {
		message, err := a.stream(ctx, params, usage)
		if err != nil {
			return "", err
		}
		if message.StopReason == anthropic.StopReasonPauseTurn {
			// Sending the paused answer back unchanged makes the provider carry on from it.
			params.Messages = append(params.Messages, message.ToParam())
			continue
		}
		if err := checkStopReason(message.StopReason); err != nil {
			return "", err
		}
		// Earlier text blocks are remarks made between searches.
		for index := len(message.Content) - 1; index >= 0; index-- {
			if message.Content[index].Type == "text" {
				return message.Content[index].Text, nil
			}
		}
		return "", ErrUnusableResponse
	}
	return "", ErrIncompleteResponse
}

func (a claudeAdapter) stream(ctx context.Context, params anthropic.MessageNewParams, usage *tokenUsage) (anthropic.Message, error) {
	stream := a.messages.NewStreaming(ctx, params)
	defer func() { _ = stream.Close() }()
	var message anthropic.Message
	// A request that is stopped or fails part way has still been charged for.
	defer func() { usage.add(claudeUsage(message.Usage)) }()
	for stream.Next() {
		if err := message.Accumulate(stream.Current()); err != nil {
			return anthropic.Message{}, ErrUnusableResponse
		}
	}
	if err := stream.Err(); err != nil {
		status := 0
		var apiError *anthropic.Error
		if errors.As(err, &apiError) {
			status = apiError.StatusCode
		}
		return anthropic.Message{}, classifyFailure(ctx, err, status)
	}
	return message, nil
}

func claudeUsage(used anthropic.Usage) tokenUsage {
	return tokenUsage{
		uncachedInput: used.InputTokens,
		cacheWrite:    used.CacheCreationInputTokens,
		cacheRead:     used.CacheReadInputTokens,
		output:        used.OutputTokens,
		webSearches:   used.ServerToolUse.WebSearchRequests,
	}
}

func checkStopReason(reason anthropic.StopReason) error {
	switch reason {
	case anthropic.StopReasonEndTurn:
		return nil
	case anthropic.StopReasonRefusal:
		return ErrRefusedResponse
	case anthropic.StopReasonMaxTokens, anthropic.StopReasonPauseTurn, anthropic.StopReasonModelContextWindowExceeded:
		return ErrIncompleteResponse
	default:
		return ErrUnusableResponse
	}
}
