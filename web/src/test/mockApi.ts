import { vi } from 'vitest'

type Reply = Response | (() => Response | Promise<Response>)

interface RecordedCall {
  method: string
  url: string
  body: unknown
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export function apiError(status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response {
  return json({ error: { code, message, ...extra } }, status)
}

/**
 * Replaces `fetch` with a table of replies keyed by method and URL. The latest reply registered
 * for a route wins and keeps answering. A request with no reply fails the test loudly.
 */
export function mockApi() {
  const replies = new Map<string, Reply>()
  const recorded: RecordedCall[] = []
  // Every project page asks for these. Most tests have none.
  replies.set('GET /api/component-drawings', json({ drawings: [] }))

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = init?.method ?? 'GET'
    recorded.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined })
    const reply = replies.get(`${method} ${url}`)
    if (!reply) throw new Error(`No mocked reply for ${method} ${url}`)
    // A Response body can be read once, so hand out a copy each time.
    return typeof reply === 'function' ? reply() : reply.clone()
  }))

  return {
    on(method: string, url: string, reply: Reply) {
      replies.set(`${method} ${url}`, reply)
    },
    calls(method: string, url: string): RecordedCall[] {
      return recorded.filter((call) => call.method === method && call.url === url)
    },
    allCalls(): RecordedCall[] {
      return recorded
    },
  }
}
