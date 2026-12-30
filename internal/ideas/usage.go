package ideas

// tokenUsage adds up what one AI request was charged for. Input is counted the same way for every
// provider: uncachedInput was charged in full, cacheRead at a discount.
type tokenUsage struct {
	uncachedInput int64
	cacheWrite    int64
	cacheRead     int64
	output        int64
	webSearches   int64
}

// add does nothing on nil, which is what a request that isn't being logged has.
func (usage *tokenUsage) add(more tokenUsage) {
	if usage == nil {
		return
	}
	usage.uncachedInput += more.uncachedInput
	usage.cacheWrite += more.cacheWrite
	usage.cacheRead += more.cacheRead
	usage.output += more.output
	usage.webSearches += more.webSearches
}

func (usage *tokenUsage) logFields() []any {
	fields := []any{
		"input_tokens", usage.uncachedInput,
		"cache_write_tokens", usage.cacheWrite,
		"cache_read_tokens", usage.cacheRead,
		"output_tokens", usage.output,
	}
	if usage.webSearches > 0 {
		fields = append(fields, "web_searches", usage.webSearches)
	}
	return fields
}
