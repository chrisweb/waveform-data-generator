import { mock } from 'node:test'
import type { AudioFormat, DecodedChunk, DecoderPlugin, EncodedAudio } from '../src/types.js'

async function* fromList(chunks: readonly DecodedChunk[]): AsyncGenerator<DecodedChunk> {
    for (const chunk of chunks) {
        yield await Promise.resolve(chunk)
    }
}

/**
 * A decoder plugin for the tests: it decodes the given formats into the
 * given chunks, or into what the given function makes of the input.
 */
export function fakeDecoder(
    name: string,
    formats: readonly (AudioFormat | undefined)[],
    chunks: readonly DecodedChunk[] | ((input: EncodedAudio) => AsyncIterable<DecodedChunk>),
): DecoderPlugin & { calls: number } {
    const plugin = {
        name,
        calls: 0,
        canDecode: (format: AudioFormat | undefined) => formats.includes(format),
        decode: (input: EncodedAudio) => {
            plugin.calls++
            return typeof chunks === 'function' ? chunks(input) : fromList(chunks)
        },
    }
    return plugin
}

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
        const signal = init?.signal ?? undefined
        requests.push(url)
        signals.push(signal)
        const response = handler(url)
        if (signal === undefined || response.body === null) {
            return Promise.resolve(response)
        }
        // like the real fetch: aborting stops the download, the body errors
        // with the reason of the signal
        const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal })
        return Promise.resolve(new Response(body, { status: response.status, headers: response.headers }))
    })
    return {
        requests,
        signals,
        restore: () => {
            fetchMock.mock.restore()
        },
    }
}
