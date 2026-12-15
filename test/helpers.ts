import { mock } from 'node:test'

/** Reads every chunk of a byte stream into one Uint8Array. */
export async function collect(bytes: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
    const chunks: Uint8Array[] = []
    let length = 0
    for await (const chunk of bytes) {
        chunks.push(chunk)
        length += chunk.length
    }
    const result = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) {
        result.set(chunk, offset)
        offset += chunk.length
    }
    return result
}

/**
 * Replaces the global fetch, so that no test uses the network: every
 * request gets the response of the handler, and its URL is recorded.
 */
export function mockFetch(handler: (url: string) => Response): { restore(): void, requests: string[], signals: (AbortSignal | undefined)[] } {
    const requests: string[] = []
    const signals: (AbortSignal | undefined)[] = []
    const fetchMock = mock.method(globalThis, 'fetch', (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input)
        requests.push(url)
        signals.push(init?.signal ?? undefined)
        return Promise.resolve(handler(url))
    })
    return {
        requests,
        signals,
        restore: () => {
            fetchMock.mock.restore()
        },
    }
}
