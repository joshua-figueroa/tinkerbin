package ideas

import (
	"context"
	"encoding/base64"
	"net/http"
	"strings"

	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"
	"github.com/openai/openai-go/v3/responses"
)

type openAIAdapter struct {
	responses responses.ResponseService
	model     string
}

func newOpenAI(key, model, baseURL string, httpClient *http.Client) adapter {
	return openAIAdapter{
		responses: responses.NewResponseService(
			option.WithAPIKey(key),
			option.WithBaseURL(baseURL),
			option.WithHTTPClient(httpClient),
			option.WithMaxRetries(0),
		),
		model: model,
	}
}

func (a openAIAdapter) generate(ctx context.Context, request providerRequest) (string, error) {
	var httpResponse *http.Response
	input := responses.ResponseNewParamsInputUnion{OfString: openai.String(request.data)}
	if len(request.images) > 0 {
		content := responses.ResponseInputMessageContentListParam{
			responses.ResponseInputContentParamOfInputText(request.data),
		}
		for _, image := range request.images {
			imageParam := &responses.ResponseInputImageParam{
				Detail:   responses.ResponseInputImageDetailHigh,
				ImageURL: openai.String("data:" + image.MediaType + ";base64," + base64.StdEncoding.EncodeToString(image.Data)),
			}
			content = append(content, responses.ResponseInputContentUnionParam{OfInputImage: imageParam})
		}
		input = responses.ResponseNewParamsInputUnion{OfInputItemList: []responses.ResponseInputItemUnionParam{
			responses.ResponseInputItemParamOfInputMessage(content, "user"),
		}}
	}
	response, err := a.responses.New(ctx, responses.ResponseNewParams{
		Model:           a.model,
		Instructions:    openai.String(request.instructions),
		Input:           input,
		MaxOutputTokens: openai.Int(int64(request.outputTokens)),
		Store:           openai.Bool(false),
		Text: responses.ResponseTextConfigParam{
			Format: responses.ResponseFormatTextConfigUnionParam{
				OfJSONSchema: &responses.ResponseFormatTextJSONSchemaConfigParam{
					Name:   request.schemaName,
					Schema: request.schema,
					Strict: openai.Bool(true),
				},
			},
		},
	}, option.WithResponseInto(&httpResponse))
	status := responseStatus(httpResponse)
	if err != nil || status < 200 || status >= 300 {
		return "", classifyFailure(ctx, err, status)
	}
	request.usage.add(tokenUsage{
		uncachedInput: response.Usage.InputTokens - response.Usage.InputTokensDetails.CachedTokens,
		cacheRead:     response.Usage.InputTokensDetails.CachedTokens,
		output:        response.Usage.OutputTokens,
	})
	if response.Status == "failed" {
		if response.Error.Code == "rate_limit_exceeded" {
			return "", ErrRateLimited
		}
		return "", ErrProviderUnavailable
	}
	switch response.Status {
	case "incomplete":
		if response.IncompleteDetails.Reason == "content_filter" {
			return "", ErrRefusedResponse
		}
		return "", ErrIncompleteResponse
	case "queued", "in_progress", "cancelled":
		return "", ErrIncompleteResponse
	case "completed":
	default:
		return "", ErrUnusableResponse
	}

	var text strings.Builder
	for _, item := range response.Output {
		if item.Type != "message" {
			continue
		}
		if item.Role != "assistant" {
			return "", ErrUnusableResponse
		}
		if item.Status != "completed" {
			return "", ErrIncompleteResponse
		}
		for _, content := range item.Content {
			switch content.Type {
			case "refusal":
				return "", ErrRefusedResponse
			case "output_text":
				text.WriteString(content.Text)
			}
		}
	}
	if text.Len() == 0 {
		return "", ErrUnusableResponse
	}
	return text.String(), nil
}
