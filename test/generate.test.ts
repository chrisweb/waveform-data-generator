import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import nodeFs, { type ReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { mock } from 'node:test'
import { builtinDecoder } from '../src/decoders/builtin.js'
import { ffmpegDecoder } from '../src/decoders/ffmpeg.js'
import {
    DecodeFailedError,
    DecoderBugError,
    InternalError,
    InvalidArgumentError,
    InvalidOptionError,
    NoAudioError,
    ReadFailedError,
    UnsupportedFormatError,
} from '../src/errors.js'
import { generatePeaks } from '../src/generate.js'
import type { DecodedChunk, DecodeOptions, DecoderPlugin, EncodedAudio, GeneratePeaksOptions } from '../src/types.js'
import { createWav, demoTrackPath, fakeDecoder, mockFetch } from './helpers.js'

// the first 12 bytes of a wav file, enough to recognize the format
const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 1, 2, 3, 4])
const textBytes = new TextEncoder().encode('this is not audio\n')
const steps: DecodedChunk = { channelData: [Float32Array.from([0.1, 0.2, 0.3, 0.4, 0.5])], sampleRate: 5 }

const directory = await mkdtemp(join(tmpdir(), 'waveform-test-'))
process.once('exit', () => {
    void rm(directory, { recursive: true, force: true })
})

await test('generate: the first decoder that can decode the format decodes it', async () => {
    const mp3Only = fakeDecoder('mp3-only', ['mp3'], [steps])
    const wavOnly = fakeDecoder('wav-only', ['wav'], [steps])
    const result = await generatePeaks(wavBytes, { decoder: [mp3Only, wavOnly], peaks: 5 })
    assert.deepEqual(result.peaks, [20, 40, 60, 80, 100])
    assert.equal(mp3Only.calls, 0)
    assert.equal(wavOnly.calls, 1)
})

await test('generate: input that is not audio is an UnsupportedFormatError naming the decoders', async () => {
    await assert.rejects(generatePeaks(textBytes, { decoder: [fakeDecoder('a', ['wav'], []), fakeDecoder('b', ['mp3'], [])] }), (error: unknown) => {
        assert.ok(error instanceof UnsupportedFormatError)
        assert.equal(error.format, undefined)
        assert.deepEqual(error.decoders, ['a', 'b'])
        return true
    })
})

await test('generate: an empty input is a NoAudioError', async () => {
    const decoder = fakeDecoder('any', ['wav', undefined], [steps])
    await assert.rejects(generatePeaks(new Uint8Array(0), { decoder }), NoAudioError)
    assert.equal(decoder.calls, 0)
})

await test('generate: a missing or empty list of decoders is an InvalidArgumentError', async () => {
    for (const decoder of [[], undefined, { name: 'no methods' }]) {
        await assert.rejects(generatePeaks(wavBytes, { decoder: decoder as unknown as DecoderPlugin }), (error: unknown) => {
            assert.ok(error instanceof InvalidArgumentError)
            assert.equal(error.argument, 'decoder')
            assert.equal(error.fault, 'bug')
            return true
        })
    }
})

await test('generate: a signal that is no AbortSignal is an InvalidArgumentError', async () => {
    // a common mistake: the controller instead of its signal
    await assert.rejects(generatePeaks(wavBytes, { decoder: fakeDecoder('wav', ['wav'], [steps]), signal: new AbortController() as unknown as AbortSignal }), (error: unknown) => {
        assert.ok(error instanceof InvalidArgumentError)
        assert.equal(error.argument, 'signal')
        return true
    })
})

await test('generate: invalid options get reported before the input gets read', async () => {
    const decoder = fakeDecoder('wav', ['wav'], [steps])
    await assert.rejects(generatePeaks(join(directory, 'missing.wav'), { decoder, peaks: 0 }), InvalidOptionError)
})

await test('generate: other errors of a decoder become a DecoderBugError', async () => {
    // an object without a prototype has no toString
    const bare = Object.create(null) as object
    for (const [cause, text] of [[new Error('boom'), /boom/], ['a string', /a string/], [undefined, /undefined/], [bare, /\[object Object\]/]] as const) {
        // eslint-disable-next-line require-yield
        const failing = fakeDecoder('failing', ['wav'], async function* () {
            await Promise.resolve()
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- a plugin can throw anything
            throw cause
        })
        await assert.rejects(generatePeaks(wavBytes, { decoder: failing }), (error: unknown) => {
            assert.ok(error instanceof DecoderBugError)
            assert.equal(error.decoder, 'failing')
            assert.equal(error.fault, 'bug')
            assert.equal(error.cause, cause)
            assert.match(error.message, text)
            return true
        })
    }
    // eslint-disable-next-line require-yield
    const throwingText = fakeDecoder('text', ['wav'], async function* () {
        await Promise.resolve()
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'not an error object'
    })
    await assert.rejects(generatePeaks(wavBytes, { decoder: throwingText }), /not an error object/)
})

await test('generate: the errors of this package that a decoder throws pass through unchanged', async () => {
    const noAudio = new NoAudioError('the file has no audio stream')
    // eslint-disable-next-line require-yield
    const decoder = fakeDecoder('no-audio', ['wav'], async function* () {
        await Promise.resolve()
        throw noAudio
    })
    await assert.rejects(generatePeaks(wavBytes, { decoder }), error => error === noAudio)
})

await test('generate: the decoder gets the path, the format and the signal', async () => {
    const filePath = join(directory, 'track.wav')
    await writeFile(filePath, wavBytes)
    const received: { input: EncodedAudio, options: DecodeOptions }[] = []
    const decoder: DecoderPlugin = {
        name: 'capturing',
        canDecode: () => true,
        decode: async function* (input, options) {
            received.push({ input, options })
            yield await Promise.resolve(steps)
        },
    }
    const controller = new AbortController()
    await generatePeaks(filePath, { decoder, peaks: 5, signal: controller.signal })
    await generatePeaks(textBytes.slice(), { decoder, peaks: 5 })
    const [fromPath, fromBytes] = received
    assert.ok(fromPath !== undefined && fromBytes !== undefined)
    assert.equal(fromPath.input.path, filePath)
    assert.equal(fromPath.options.format, 'wav')
    assert.equal(fromPath.options.signal, controller.signal)
    assert.equal(fromBytes.input.path, undefined)
    assert.equal(fromBytes.options.format, undefined)
    assert.equal(fromBytes.options.signal, undefined)
})

await test('generate: an aborted signal rejects with its reason, the decoder never runs', async () => {
    const decoder = fakeDecoder('wav', ['wav'], [steps])
    const controller = new AbortController()
    const reason = new Error('stopped')
    controller.abort(reason)
    await assert.rejects(generatePeaks(wavBytes, { decoder, signal: controller.signal }), error => error === reason)
    assert.equal(decoder.calls, 0)
})

await test('generate: aborting while decoding rejects with the reason and stops the decoder', async () => {
    const controller = new AbortController()
    const reason = new Error('stopped')
    let stopped = false
    const endless = fakeDecoder('endless', ['wav'], async function* () {
        try {
            for (;;) {
                yield await Promise.resolve(steps)
                controller.abort(reason)
            }
        } finally {
            stopped = true
        }
    })
    await assert.rejects(generatePeaks(wavBytes, { decoder: endless, peaks: 5, signal: controller.signal }), error => error === reason)
    assert.ok(stopped)
})

await test('generate: aborting while downloading rejects with the reason and stops the download', async () => {
    let cancelled = false
    let pulls = 0
    const fetchMock = mockFetch(() => new Response(new ReadableStream<Uint8Array>({
        pull: (controller) => {
            pulls++
            controller.enqueue(wavBytes.slice())
        },
        cancel: () => {
            cancelled = true
        },
    })))
    try {
        const controller = new AbortController()
        const reason = new Error('stopped')
        // a decoder that reads the whole input, it aborts after the third chunk
        const reading = fakeDecoder('reading', ['wav'], async function* (input) {
            let chunks = 0
            for await (const bytes of input.bytes) {
                chunks += bytes.length > 0 ? 1 : 0
                if (chunks === 3) {
                    controller.abort(reason)
                }
            }
            yield steps
        })
        await assert.rejects(generatePeaks(new URL('https://example.com/endless.wav'), { decoder: reading, signal: controller.signal }), error => error === reason)
        // the promise rejects right at the abort, the download stops a moment later
        await new Promise((resolve) => {
            setTimeout(resolve, 50)
        })
        assert.ok(cancelled)
        assert.ok(pulls < 100)
    } finally {
        fetchMock.restore()
    }
})

await test('generate: separate channels give one list per channel', async () => {
    const stereo: DecodedChunk = { channelData: [Float32Array.from([0.5, 0.5]), Float32Array.from([0.25, 0.25])], sampleRate: 2 }
    const result = await generatePeaks(wavBytes, { decoder: fakeDecoder('wav', ['wav'], [stereo]), peaks: 2, channels: 'separate' })
    assert.deepEqual(result.peaks, [[100, 100], [50, 50]])
})

const demoBytes = new Uint8Array(await readFile(demoTrackPath))

async function withOpenedFiles<T>(callback: (streams: ReadStream[]) => Promise<T>): Promise<T> {
    const streams: ReadStream[] = []
    const original = nodeFs.createReadStream
    const createMock = mock.method(nodeFs, 'createReadStream', (...parameters: Parameters<typeof nodeFs.createReadStream>) => {
        const stream = original(...parameters)
        streams.push(stream)
        return stream
    })
    syncBuiltinESMExports()
    try {
        return await callback(streams)
    } finally {
        createMock.mock.restore()
        syncBuiltinESMExports()
    }
}

await test('generate: the file gets closed, also when the decoder does not read it or fails', async () => {
    const wavPath = join(directory, 'closed.wav')
    await writeFile(wavPath, createWav([[3277, 6554, 9830, 13107, 16384]]))
    const textPath = join(directory, 'closed.txt')
    await writeFile(textPath, textBytes)
    await withOpenedFiles(async (streams) => {
        // ffmpeg reads the path itself
        await generatePeaks(wavPath, { decoder: ffmpegDecoder(), peaks: 5 })
        // no decoder for the format
        await assert.rejects(generatePeaks(textPath, { decoder: builtinDecoder() }), UnsupportedFormatError)
        // a decoder that fails on the first chunk
        const failing = fakeDecoder('failing', ['wav'], async function* (input) {
            for await (const bytes of input.bytes) {
                throw new Error(`boom after ${String(bytes.length)} bytes`)
            }
            yield steps
        })
        await assert.rejects(generatePeaks(wavPath, { decoder: failing }), DecoderBugError)
        assert.equal(streams.length, 3)
        for (const stream of streams) {
            assert.ok(stream.destroyed, 'a file is still open')
        }
    })
})

await test('generate: a stream that does not get decoded gets closed', async () => {
    let closed = false
    const source = async function* (): AsyncGenerator<Uint8Array> {
        try {
            yield await Promise.resolve(textBytes)
            yield await Promise.resolve(textBytes)
        } finally {
            closed = true
        }
    }
    await assert.rejects(generatePeaks(source(), { decoder: fakeDecoder('wav', ['wav'], [steps]) }), UnsupportedFormatError)
    assert.ok(closed)
})

// a stream that sends its first bytes, then nothing anymore
async function* stalling(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
    yield await Promise.resolve(bytes)
    await new Promise(() => undefined)
}

await test('generate: aborting stops a stream that stopped sending', async () => {
    const cases: [string, DecoderPlugin, Uint8Array][] = [
        ['builtin, in the first bytes', builtinDecoder(), demoBytes.slice(0, 5)],
        ['builtin, in the middle', builtinDecoder(), demoBytes.slice(0, 200_000)],
        ['ffmpeg, in the first bytes', ffmpegDecoder(), demoBytes.slice(0, 5)],
        ['ffmpeg, in the middle', ffmpegDecoder(), demoBytes.slice(0, 200_000)],
    ]
    for (const [name, decoder, bytes] of cases) {
        const controller = new AbortController()
        const reason = new Error(`stopped: ${name}`)
        setTimeout(() => {
            controller.abort(reason)
        }, 100)
        await assert.rejects(generatePeaks(stalling(bytes), { decoder, signal: controller.signal }), error => error === reason)
    }
})

await test('generate: a timeout stops decoding audio that is in memory', async () => {
    await assert.rejects(generatePeaks(demoBytes, { decoder: builtinDecoder(), signal: AbortSignal.timeout(100) }), { name: 'TimeoutError' })
})

await test('generate: errors while reading the input are a ReadFailedError, chunks that are no bytes an InvalidArgumentError', async () => {
    const cause = new Error('the disk is gone')
    // eslint-disable-next-line require-yield
    const failing = async function* (): AsyncGenerator<Uint8Array> {
        await Promise.resolve()
        throw cause
    }
    await assert.rejects(generatePeaks(failing(), { decoder: fakeDecoder('wav', ['wav'], [steps]) }), (error: unknown) => {
        assert.ok(error instanceof ReadFailedError)
        assert.equal(error.fault, 'environment')
        assert.equal(error.cause, cause)
        return true
    })
    const text = async function* (): AsyncGenerator<string> {
        yield await Promise.resolve('RIFF....WAVE')
    }
    await assert.rejects(generatePeaks(text() as unknown as AsyncIterable<Uint8Array>, { decoder: fakeDecoder('wav', ['wav'], [steps]) }), (error: unknown) => {
        assert.ok(error instanceof InvalidArgumentError)
        assert.equal(error.argument, 'input')
        return true
    })
})

await test('generate: a decoder whose canDecode fails is a DecoderBugError', async () => {
    const cause = new Error('canDecode is broken')
    const broken: DecoderPlugin = {
        name: 'broken',
        canDecode: () => {
            throw cause
        },
        decode: () => fakeDecoder('x', [], [steps]).decode({ bytes: stalling(textBytes) }, { format: undefined }),
    }
    await assert.rejects(generatePeaks(wavBytes, { decoder: broken }), (error: unknown) => {
        assert.ok(error instanceof DecoderBugError)
        assert.equal(error.decoder, 'broken')
        assert.equal(error.cause, cause)
        return true
    })
})

await test('generate: no options is an InvalidArgumentError, the decoder is missing', async () => {
    await assert.rejects(generatePeaks(wavBytes, undefined as unknown as GeneratePeaksOptions), (error: unknown) => {
        assert.ok(error instanceof InvalidArgumentError)
        assert.equal(error.argument, 'decoder')
        return true
    })
})

await test('generate: flac with an id3 tag gets decoded by ffmpeg, the builtin decoder does not invent peaks for it', async () => {
    const flacPath = join(directory, 'sine.flac')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'flac', flacPath])
    const tag = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20, ...new Array<number>(20).fill(0)])
    const tagged = new Uint8Array([...tag, ...await readFile(flacPath)])
    const result = await generatePeaks(tagged, { decoder: [builtinDecoder(), ffmpegDecoder()] })
    assert.ok(Math.abs(result.duration - 1) < 0.05, `duration ${String(result.duration)}`)
    assert.equal(result.channelCount, 1)
})

await test('generate: random bytes behind an id3 tag are a DecodeFailedError of ffmpeg', async () => {
    let seed = 7
    const random = Uint8Array.from({ length: 100_000 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) & 255)
    random.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0])
    await assert.rejects(generatePeaks(random, { decoder: [builtinDecoder(), ffmpegDecoder()] }), (error: unknown) => {
        assert.ok(error instanceof DecodeFailedError)
        assert.equal(error.decoder, 'ffmpeg')
        return true
    })
})

await test('generate: a decoder that yields audio of the wrong shape is a DecoderBugError, not the input', async () => {
    const wrongShapes = [
        { channelData: [Float32Array.from([0.1, 0.2]), Float32Array.from([0.1])], sampleRate: 2 },
        // one channel instead of a list of channels
        { channelData: Float32Array.from([0.1, 0.2]), sampleRate: 2 },
        { channelData: [null], sampleRate: 2 },
        null,
    ]
    for (const chunk of wrongShapes) {
        const wrongShape = fakeDecoder('wrong shape', ['wav'], [chunk as unknown as DecodedChunk])
        await assert.rejects(generatePeaks(wavBytes, { decoder: wrongShape, peaks: 1 }), (error: unknown) => {
            assert.ok(error instanceof DecoderBugError, String(error))
            assert.equal(error.decoder, 'wrong shape')
            assert.equal(error.fault, 'bug')
            return true
        })
    }
})

await test('generate: samples that are not numbers from a decoder are a DecodeFailedError, damaged audio', async () => {
    const damaged = fakeDecoder('damaged', ['wav'], [{ channelData: [Float32Array.from([0.1, Number.NaN])], sampleRate: 2 }])
    await assert.rejects(generatePeaks(wavBytes, { decoder: damaged, peaks: 1 }), (error: unknown) => {
        assert.ok(error instanceof DecodeFailedError)
        assert.equal(error.decoder, 'damaged')
        assert.equal(error.fault, 'input')
        return true
    })
})

await test('generate: the errors of a plugin pass through, also from another copy of the package', async () => {
    const copy = await import(new URL('../src/errors.js?copy', import.meta.url).href) as typeof import('../src/errors.js')
    for (const thrown of [new UnsupportedFormatError('ogg', ['own']), new copy.UnsupportedFormatError('ogg', ['own'])]) {
        // eslint-disable-next-line require-yield
        const plugin = fakeDecoder('own', ['wav'], async function* () {
            await Promise.resolve()
            throw thrown
        })
        await assert.rejects(generatePeaks(wavBytes, { decoder: plugin }), (error: unknown) => error === thrown)
    }
})

await test('generate: an unexpected error is an InternalError, an abort still rejects with its reason', async () => {
    const cause = new TypeError('boom')
    const hostile = new Proxy({}, {
        has() {
            throw cause
        },
    })
    await assert.rejects(generatePeaks(hostile as AsyncIterable<Uint8Array>, { decoder: fakeDecoder('wav', ['wav'], [steps]) }), (error: unknown) => {
        assert.ok(error instanceof InternalError)
        assert.equal(error.fault, 'bug')
        assert.equal(error.cause, cause)
        return true
    })
    const reason = new Error('stop')
    await assert.rejects(generatePeaks(wavBytes, { decoder: fakeDecoder('wav', ['wav'], [steps]), signal: AbortSignal.abort(reason) }), (error: unknown) => error === reason)
})
