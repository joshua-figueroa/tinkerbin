package ideas

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"google.golang.org/genai"
)

type geminiAdapter struct {
	models *genai.Models
	model  string
}

func newGemini(key, model, baseURL string, httpClient *http.Client) (adapter, error) {
	attempts := int32(1)
	client, err := genai.NewClient(context.Background(), &genai.ClientConfig{
		Backend:    genai.BackendGeminiAPI,
		APIKey:     key,
		HTTPClient: httpClient,
		HTTPOptions: genai.HTTPOptions{
			BaseURL:      baseURL,
			APIVersion:   "v1beta",
			RetryOptions: &genai.HTTPRetryOptions{Attempts: &attempts},
		},
	})
	if err != nil {
		return nil, ErrProviderUnavailable
	}
	return geminiAdapter{models: client.Models, model: model}, nil
}

func (a geminiAdapter) generate(ctx context.Context, request providerRequest) (string, error) {
	if a.models == nil {
		return "", ErrProviderUnavailable
	}
	userContent := genai.NewContentFromText(request.data, genai.RoleUser)
	for _, image := range request.images {
		userContent.Parts = append(userContent.Parts, &genai.Part{InlineData: &genai.Blob{Data: image.Data, MIMEType: image.MediaType}})
	}
	contents := []*genai.Content{userContent}
	response, err := a.models.GenerateContent(ctx, a.model, contents, &genai.GenerateContentConfig{
		SystemInstruction:     genai.NewContentFromText(request.instructions, ""),
		MaxOutputTokens:       int32(request.outputTokens),
		ResponseMIMEType:      "application/json",
		ResponseJsonSchema:    request.schema,
		AutomaticContinuation: genai.Ptr(false),
	})
	if err != nil {
		return "", geminiFailure(ctx, err)
	}
	if used := response.UsageMetadata; used != nil {
		request.usage.add(tokenUsage{
			uncachedInput: int64(used.PromptTokenCount - used.CachedContentTokenCount),
			cacheRead:     int64(used.CachedContentTokenCount),
			output:        int64(used.CandidatesTokenCount + used.ThoughtsTokenCount),
		})
	}
	if response.PromptFeedback != nil && response.PromptFeedback.BlockReason != "" &&
		response.PromptFeedback.BlockReason != genai.BlockedReasonUnspecified {
		return "", ErrRefusedResponse
	}
	if len(response.Candidates) != 1 {
		return "", ErrUnusableResponse
	}
	candidate := response.Candidates[0]
	if candidate == nil {
		return "", ErrUnusableResponse
	}
	switch candidate.FinishReason {
	case genai.FinishReasonMaxTokens:
		return "", ErrIncompleteResponse
	case genai.FinishReasonSafety, genai.FinishReasonRecitation, genai.FinishReasonBlocklist,
		genai.FinishReasonProhibitedContent, genai.FinishReasonSPII, genai.FinishReasonImageSafety:
		return "", ErrRefusedResponse
	case genai.FinishReasonStop:
	default:
		return "", ErrUnusableResponse
	}
	if candidate.Content == nil {
		return "", ErrUnusableResponse
	}
	var text strings.Builder
	for _, part := range candidate.Content.Parts {
		if part != nil && !part.Thought {
			text.WriteString(part.Text)
		}
	}
	if text.Len() == 0 {
		return "", ErrUnusableResponse
	}
	return text.String(), nil
}

func geminiFailure(ctx context.Context, err error) error {
	var apiError genai.APIError
	if errors.As(err, &apiError) {
		if apiError.Code == 400 {
			for _, detail := range apiError.Details {
				if detail["@type"] == "type.googleapis.com/google.rpc.ErrorInfo" && detail["reason"] == "API_KEY_INVALID" {
					return ErrKeyRejected
				}
			}
		}
		return classifyFailure(ctx, err, apiError.Code)
	}
	var syntaxError *json.SyntaxError
	var typeError *json.UnmarshalTypeError
	if errors.As(err, &syntaxError) || errors.As(err, &typeError) {
		return ErrUnusableResponse
	}
	return classifyFailure(ctx, err, 0)
}
