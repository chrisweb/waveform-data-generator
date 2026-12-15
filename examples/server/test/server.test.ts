import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import type { DecoderPlugin } from 'waveform-data-generator'
import { createPeaksServer, type PeaksServerOptions } from '../src/server.ts'

const audioDirectory = fileURLToPath(new URL('../../../demo/', import.meta.url))
const v1Peaks = (JSON.parse(await readFile(new URL('../../../test/fixtures/demo-mono-44100.json', import.meta.url), 'utf8')) as { peaks: number[] }).peaks

const server = createPeaksServer({ audioDirectory })
await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
})
const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`

interface ErrorBody {
    error: { code: string, message: string }
}

/** A 16-bit mono wav file at 44100 Hz. */
function wav(samples: number[]): Uint8Array {
    const bytes = new Uint8Array(44 + samples.length * 2)
    const view = new DataView(bytes.buffer)
    const text = (offset: number, value: string): void => {
        for (let index = 0; index < value.length; index++) {
            view.setUint8(offset + index, value.charCodeAt(index))
        }
    }
    text(0, 'RIFF')
    view.setUint32(4, 36 + samples.length * 2, true)
    text(8, 'WAVE')
    text(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 44100, true)
    view.setUint32(28, 88200, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    text(36, 'data')
    view.setUint32(40, samples.length * 2, true)
    samples.forEach((sample, index) => {
        view.setInt16(44 + index * 2, sample, true)
    })
    return bytes
}

await test('example server: shows its readme as home page', async () => {
    const response = await fetch(`${origin}/`)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /^text\/html/)
    assert.match(await response.text(), /<h1>waveform-data-generator example server<\/h1>/)
})

await test('example server: returns the peaks of a file of its audio directory', async () => {
    const response = await fetch(`${origin}/peaks?file=868276.ogg`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/json')
    const { peaks } = await response.json() as { peaks: number[] }
    assert.equal(peaks.length, v1Peaks.length)
    peaks.forEach((peak, index) => {
        assert.ok(Math.abs(peak - (v1Peaks[index] as number)) <= 1, `peak ${String(index)}`)
    })
})

await test('example server: reads no file outside of its audio directory', async () => {
    for (const file of ['../package.json', '..', '.hidden', '']) {
        const response = await fetch(`${origin}/peaks?file=${encodeURIComponent(file)}`)
        assert.equal(response.status, 400, file)
        assert.equal((await response.json() as ErrorBody).error.code, 'ERR_INVALID_INPUT')
    }
})

await test('example server: a missing file is a 404', async () => {
    const response = await fetch(`${origin}/peaks?file=missing.mp3`)
    assert.equal(response.status, 404)
    assert.equal((await response.json() as ErrorBody).error.code, 'ERR_NOT_FOUND')
})

await test('example server: an invalid option is a 400', async () => {
    const response = await fetch(`${origin}/peaks?file=868276.ogg&peaks=0`)
    assert.equal(response.status, 400)
    assert.equal((await response.json() as ErrorBody).error.code, 'ERR_INVALID_OPTION')
})

await test('example server: returns the peaks of an uploaded file', async () => {
    const body = wav([3277, -3277, 6554, -6554, 9830, -9830, 13107, -13107, 16384, -16384])
    const response = await fetch(`${origin}/peaks?peaks=5&method=average&channels=mix`, { method: 'POST', body })
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json() as { peaks: number[] }).peaks, [20, 40, 60, 80, 100])
})

await test('example server: an upload that can not be decoded is a 422', async () => {
    const response = await fetch(`${origin}/peaks`, { method: 'POST', body: 'this is not audio' })
    assert.equal(response.status, 422)
    assert.equal((await response.json() as ErrorBody).error.code, 'ERR_DECODE_FAILED')
})

await test('example server: too few samples are a 422', async () => {
    const response = await fetch(`${origin}/peaks?peaks=200`, { method: 'POST', body: wav([1000, 2000, 3000]) })
    assert.equal(response.status, 422)
    assert.equal((await response.json() as ErrorBody).error.code, 'ERR_NOT_ENOUGH_SAMPLES')
})

await test('example server: other pages are a 404', async () => {
    for (const [method, path] of [['GET', '/unknown'], ['DELETE', '/peaks'], ['POST', '/']]) {
        const response = await fetch(`${origin}${String(path)}`, { method: String(method) })
        assert.equal(response.status, 404, `${String(method)} ${String(path)}`)
    }
})

await new Promise((resolve) => {
    server.close(resolve)
})

/** Runs fn with a server of its own, with other options than the server above. */
async function withServer(options: PeaksServerOptions, fn: (origin: string) => Promise<void>): Promise<void> {
    const ownServer = createPeaksServer(options)
    await new Promise<void>((resolve) => {
        ownServer.listen(0, '127.0.0.1', resolve)
    })
    try {
        await fn(`http://127.0.0.1:${String((ownServer.address() as AddressInfo).port)}`)
    } finally {
        await new Promise((resolve) => {
            ownServer.close(resolve)
        })
    }
}

/** A promise and the function that resolves it. */
function deferred(): { promise: Promise<void>, resolve: () => void } {
    let resolve = (): void => undefined
    const promise = new Promise<void>((resolvePromise) => {
        resolve = resolvePromise
    })
    return { promise, resolve }
}

/** A stream of the bytes in chunks of the given size, sent without a content length. */
function streamOf(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
    let offset = 0
    return new ReadableStream({
        pull(controller) {
            if (offset >= bytes.length) {
                controller.close()
                return
            }
            controller.enqueue(bytes.slice(offset, offset + size))
            offset += size
        },
    })
}

await test('example server: an upload larger than the limit is a 413, also without a content length', async () => {
    await withServer({ audioDirectory, maxUploadBytes: 1000 }, async (ownOrigin) => {
        // a wav goes to the builtin decoder, unknown bytes to ffmpeg
        for (const body of [wav(new Array<number>(1000).fill(1000)), new Uint8Array(2000).fill(1)]) {
            const withLength = await fetch(`${ownOrigin}/peaks`, { method: 'POST', body })
            assert.equal(withLength.status, 413)
            assert.equal((await withLength.json() as ErrorBody).error.code, 'ERR_UPLOAD_TOO_LARGE')
            const streamed = await fetch(`${ownOrigin}/peaks`, { method: 'POST', body: streamOf(body, 400), duplex: 'half' })
            assert.equal(streamed.status, 413)
            assert.equal((await streamed.json() as ErrorBody).error.code, 'ERR_UPLOAD_TOO_LARGE')
        }
        const small = await fetch(`${ownOrigin}/peaks?peaks=5`, { method: 'POST', body: streamOf(wav(new Array<number>(400).fill(1000)), 400), duplex: 'half' })
        assert.equal(small.status, 200)
    })
})

await test('example server: stops decoding when the client disconnects', async () => {
    const started = deferred()
    const stopped = deferred()
    // decodes for 10 seconds, so that a server that does not stop it still ends
    const slow: DecoderPlugin = {
        name: 'slow',
        canDecode: () => true,
        decode: async function* () {
            started.resolve()
            try {
                for (let chunk = 0; chunk < 2000; chunk++) {
                    yield { channelData: [new Float32Array(1000)], sampleRate: 44100 }
                    await new Promise(resolve => setTimeout(resolve, 5))
                }
            } finally {
                stopped.resolve()
            }
        },
    }
    await withServer({ audioDirectory, decoders: [slow] }, async (ownOrigin) => {
        const client = new AbortController()
        const response = fetch(`${ownOrigin}/peaks?file=868276.ogg`, { signal: client.signal })
        await started.promise
        client.abort()
        await assert.rejects(response)
        const timeout = new Promise<string>(resolve => setTimeout(resolve, 5000, 'still decoding after 5 seconds').unref())
        assert.equal(await Promise.race([stopped.promise.then(() => 'stopped'), timeout]), 'stopped')
    })
})

await test('example server: the answer to a too large upload closes the connection, the client would send it all', async () => {
    await withServer({ audioDirectory, maxUploadBytes: 1000 }, async (ownOrigin) => {
        const { hostname, port } = new URL(ownOrigin)
        const { status, connection, closed } = await new Promise<{ status: number, connection: string | undefined, closed: Promise<void> }>((resolve, reject) => {
            const request = httpRequest({ hostname, port, path: '/peaks', method: 'POST', headers: { 'Content-Length': '2000' } })
            const closed = new Promise<void>(resolveClose => request.once('close', () => {
                resolveClose()
            }))
            request.once('error', reject)
            request.once('response', (response) => {
                response.resume()
                resolve({ status: response.statusCode ?? 0, connection: response.headers.connection, closed })
            })
            request.end(new Uint8Array(2000))
        })
        assert.equal(status, 413)
        assert.equal(connection, 'close')
        await closed
    })
})
