import assert from 'node:assert/strict'
import fsPromises, { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { execFileSync } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import test, { mock } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DecodeFailedError, DecoderBugError, DecoderUnavailableError, type DecoderPlugin } from 'waveform-data-generator'
import { builtinDecoder } from 'waveform-data-generator/builtin'
import { createPeaksServer, type PeaksServerOptions } from '../src/server.ts'

const audioDirectory = fileURLToPath(new URL('../../../demo/', import.meta.url))
const v1Peaks = (JSON.parse(await readFile(new URL('../../../test/fixtures/demo-mono-44100.json', import.meta.url), 'utf8')) as { peaks: number[] }).peaks

const server = createPeaksServer({ audioDirectory })
await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
})
const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`

interface ErrorBody {
    error: { code: string, fault: string, message: string }
}

/** The code and the fault of an error response. */
async function errorOf(response: Response): Promise<{ code: string, fault: string }> {
    const { error } = await response.json() as ErrorBody
    return { code: error.code, fault: error.fault }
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
        assert.deepEqual(await errorOf(response), { code: 'ERR_INVALID_INPUT', fault: 'input' })
    }
})

await test('example server: a missing file is a 404', async () => {
    const response = await fetch(`${origin}/peaks?file=missing.mp3`)
    assert.equal(response.status, 404)
    assert.deepEqual(await errorOf(response), { code: 'ERR_NOT_FOUND', fault: 'input' })
})

await test('example server: an invalid option is a 400', async () => {
    const response = await fetch(`${origin}/peaks?file=868276.ogg&peaks=0`)
    assert.equal(response.status, 400)
    assert.deepEqual(await errorOf(response), { code: 'ERR_INVALID_OPTION', fault: 'input' })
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
    assert.deepEqual(await errorOf(response), { code: 'ERR_DECODE_FAILED', fault: 'input' })
})

await test('example server: too few samples are a 422', async () => {
    const response = await fetch(`${origin}/peaks?peaks=200`, { method: 'POST', body: wav([1000, 2000, 3000]) })
    assert.equal(response.status, 422)
    assert.deepEqual(await errorOf(response), { code: 'ERR_NOT_ENOUGH_SAMPLES', fault: 'input' })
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
            assert.deepEqual(await errorOf(withLength), { code: 'ERR_UPLOAD_TOO_LARGE', fault: 'input' })
            const streamed = await fetch(`${ownOrigin}/peaks`, { method: 'POST', body: streamOf(body, 400), duplex: 'half' })
            assert.equal(streamed.status, 413)
            assert.deepEqual(await errorOf(streamed), { code: 'ERR_UPLOAD_TOO_LARGE', fault: 'input' })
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

/** A decoder that throws the error as soon as it starts. */
function throwing(error: unknown): DecoderPlugin {
    return {
        name: 'throwing',
        canDecode: () => true,
        // eslint-disable-next-line require-yield
        decode: async function* () {
            await Promise.resolve()
            throw error
        },
    }
}

await test('example server: an unsupported format is a 415', async () => {
    await withServer({ audioDirectory, decoders: [builtinDecoder()] }, async (ownOrigin) => {
        const response = await fetch(`${ownOrigin}/peaks`, { method: 'POST', body: 'this is not audio' })
        assert.equal(response.status, 415)
        assert.deepEqual(await errorOf(response), { code: 'ERR_UNSUPPORTED_FORMAT', fault: 'input' })
    })
})

await test('example server: the status follows the fault, also for codes the server does not name', async () => {
    // the errors of a second copy of the package, like a plugin can bring
    const copy = await import(new URL('../../../dist/errors.js?copy', import.meta.url).href) as typeof import('waveform-data-generator')
    const cases: [unknown, number, { code: string, fault: string }][] = [
        [new DecoderUnavailableError('throwing', 'ffmpeg was stopped'), 503, { code: 'ERR_DECODER_UNAVAILABLE', fault: 'environment' }],
        [new DecoderBugError('throwing', 'a bug'), 500, { code: 'ERR_DECODER_BUG', fault: 'bug' }],
        [new Error('a plain error'), 500, { code: 'ERR_DECODER_BUG', fault: 'bug' }],
        [new copy.DecodeFailedError('throwing', 'damaged'), 422, { code: 'ERR_DECODE_FAILED', fault: 'input' }],
        [new DecodeFailedError('throwing', 'damaged'), 422, { code: 'ERR_DECODE_FAILED', fault: 'input' }],
    ]
    for (const [thrown, status, expected] of cases) {
        await withServer({ audioDirectory, decoders: [throwing(thrown)] }, async (ownOrigin) => {
            const response = await fetch(`${ownOrigin}/peaks?file=868276.ogg`)
            assert.equal(response.status, status, expected.code)
            assert.deepEqual(await errorOf(response), expected)
        })
    }
})

await test('example server: a file of the audio directory that can not be read is a 503', { skip: process.platform !== 'win32' && process.getuid?.() === 0 ? 'root reads every file' : false }, async () => {
    const lockedDirectory = await mkdtemp(join(tmpdir(), 'waveform-example-'))
    const path = join(lockedDirectory, 'locked.wav')
    await writeFile(path, wav([1000, 2000, 3000]))
    try {
        // stat works on such a file, opening it does not
        if (process.platform === 'win32') {
            execFileSync('icacls', [path, '/deny', '*S-1-1-0:(RD)'])
        } else {
            await chmod(path, 0)
        }
        await withServer({ audioDirectory: lockedDirectory }, async (ownOrigin) => {
            const response = await fetch(`${ownOrigin}/peaks?file=locked.wav`)
            assert.equal(response.status, 503)
            assert.deepEqual(await errorOf(response), { code: 'ERR_READ_FAILED', fault: 'environment' })
        })
    } finally {
        if (process.platform === 'win32') {
            execFileSync('icacls', [path, '/remove:d', '*S-1-1-0'])
        }
        await rm(lockedDirectory, { recursive: true, force: true })
    }
})

await test('example server: an error with a fault this version does not know is a 500', async () => {
    const future = Object.assign(new DecodeFailedError('throwing', 'a fault of the future'), { fault: 'unheard of' })
    await withServer({ audioDirectory, decoders: [throwing(future)] }, async (ownOrigin) => {
        const response = await fetch(`${ownOrigin}/peaks?file=868276.ogg`)
        assert.equal(response.status, 500)
        assert.deepEqual(await errorOf(response), { code: 'ERR_DECODE_FAILED', fault: 'unheard of' })
    })
})

await test('example server: an audio directory that can not be read is a 503, not a missing file', async () => {
    // the server can not look into its audio directory (no permission)
    const originalStat = fsPromises.stat
    const statMock = mock.method(fsPromises, 'stat', (path: string, ...rest: unknown[]) => path.endsWith('868276.ogg') ?
        Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })) :
        (originalStat as (...values: unknown[]) => Promise<unknown>)(path, ...rest))
    syncBuiltinESMExports()
    try {
        await withServer({ audioDirectory }, async (ownOrigin) => {
            const response = await fetch(`${ownOrigin}/peaks?file=868276.ogg`)
            assert.equal(response.status, 503)
            assert.deepEqual(await errorOf(response), { code: 'ERR_READ_FAILED', fault: 'environment' })
        })
    } finally {
        statMock.mock.restore()
        syncBuiltinESMExports()
    }
})
