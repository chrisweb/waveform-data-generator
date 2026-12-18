import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { AudioFormat, DecodedChunk, DecoderPlugin, EncodedAudio } from '../src/types.js'

// the tests run from .test-build/test, the repository root is two levels up
const rootDirectory = new URL('../../', import.meta.url)

/** The demo song, it contains MP3 audio despite its .ogg extension. */
export const demoTrackPath = fileURLToPath(new URL('demo/868276.ogg', rootDirectory))

/** The peaks of a fixture in test/fixtures, a JSON file with a peaks list. */
export async function readFixturePeaks(name: string): Promise<number[]> {
    const fixture = JSON.parse(await readFile(new URL(`test/fixtures/${name}`, rootDirectory), 'utf8')) as { peaks: number[] }
    return fixture.peaks
}

/**
 * Compares peaks with a tolerance: the fixtures were made with one decoder
 * build, other decoders and builds can round a sample differently.
 */
export function assertPeaksClose(actual: readonly number[], expected: readonly number[], tolerance = 1): void {
    assert.equal(actual.length, expected.length, 'the number of peaks')
    actual.forEach((peak, index) => {
        const expectedPeak = expected[index] as number
        assert.ok(Math.abs(peak - expectedPeak) <= tolerance, `peak ${String(index)} is ${String(peak)}, expected ${String(expectedPeak)}`)
    })
}

/**
 * A WAV file at 44100 Hz (or the given sample rate), with one list of samples
 * per channel: integers for int16, numbers from -1 to 1 for float32.
 */
export function createWav(channels: readonly (readonly number[])[], options: { sampleRate?: number, format?: 'int16' | 'float32' } = {}): Uint8Array {
    const sampleRate = options.sampleRate ?? 44100
    const float = options.format === 'float32'
    const bytesPerSample = float ? 4 : 2
    const frames = channels[0]?.length ?? 0
    const blockAlign = channels.length * bytesPerSample
    const bytes = new Uint8Array(44 + frames * blockAlign)
    const view = new DataView(bytes.buffer)
    const text = (offset: number, value: string): void => {
        for (let index = 0; index < value.length; index++) {
            view.setUint8(offset + index, value.charCodeAt(index))
        }
    }
    text(0, 'RIFF')
    view.setUint32(4, 36 + frames * blockAlign, true)
    text(8, 'WAVE')
    text(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, float ? 3 : 1, true)
    view.setUint16(22, channels.length, true)
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * blockAlign, true)
    view.setUint16(32, blockAlign, true)
    view.setUint16(34, bytesPerSample * 8, true)
    text(36, 'data')
    view.setUint32(40, frames * blockAlign, true)
    for (let frame = 0; frame < frames; frame++) {
        channels.forEach((channel, index) => {
            const offset = 44 + frame * blockAlign + index * bytesPerSample
            const sample = channel[frame] as number
            if (float) {
                view.setFloat32(offset, sample, true)
            } else {
                view.setInt16(offset, sample, true)
            }
        })
    }
    return bytes
}

/** Runs the callback with a new temporary directory, removed afterwards. */
export async function withTemporaryDirectory<T>(callback: (directory: string) => Promise<T>): Promise<T> {
    const directory = await mkdtemp(join(tmpdir(), 'waveform-test-'))
    try {
        return await callback(directory)
    } finally {
        await rm(directory, { recursive: true, force: true, maxRetries: 5 })
    }
}

/** Splits bytes into chunks of the given size, as an async iterable. */
export async function* chunksOf(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
    for (let offset = 0; offset < bytes.length; offset += size) {
        yield await Promise.resolve(bytes.slice(offset, offset + size))
    }
}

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
        // like the real fetch: aborting ends the download right away, the
        // body errors with the reason of the signal
        const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader()
        const body = new ReadableStream<Uint8Array>({
            start: (controller) => {
                signal.addEventListener('abort', () => {
                    controller.error(signal.reason)
                    void reader.cancel(signal.reason)
                }, { once: true })
            },
            pull: async (controller) => {
                const { done, value } = await reader.read()
                if (done) {
                    controller.close()
                } else {
                    controller.enqueue(value)
                }
            },
            cancel: reason => reader.cancel(reason),
        })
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

/** A 1x1 pixel bitmap: a media file without an audio stream. */
export function createBitmap(): Uint8Array {
    const bitmap = new Uint8Array(58)
    const view = new DataView(bitmap.buffer)
    view.setUint8(0, 0x42)
    view.setUint8(1, 0x4D)
    view.setUint32(2, 58, true)
    view.setUint32(10, 54, true)
    view.setUint32(14, 40, true)
    view.setInt32(18, 1, true)
    view.setInt32(22, 1, true)
    view.setUint16(26, 1, true)
    view.setUint16(28, 24, true)
    view.setUint32(34, 4, true)
    return bitmap
}
