import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
    DecodeFailedError,
    InvalidOptionError,
    NoAudioError,
    UnsupportedFormatError,
} from '../src/errors.js'
import { generatePeaks } from '../src/generate.js'
import type { DecodedChunk, DecodeOptions, DecoderPlugin, EncodedAudio } from '../src/types.js'
import { fakeDecoder, mockFetch } from './helpers.js'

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

await test('generate: a missing or empty list of decoders is an InvalidOptionError', async () => {
    for (const decoder of [[], undefined, { name: 'no methods' }]) {
        await assert.rejects(generatePeaks(wavBytes, { decoder: decoder as unknown as DecoderPlugin }), (error: unknown) => {
            assert.ok(error instanceof InvalidOptionError)
            assert.equal(error.option, 'decoder')
            return true
        })
    }
})

await test('generate: invalid options get reported before the input gets read', async () => {
    const decoder = fakeDecoder('wav', ['wav'], [steps])
    await assert.rejects(generatePeaks(join(directory, 'missing.wav'), { decoder, peaks: 0 }), InvalidOptionError)
})

await test('generate: other errors of a decoder become a DecodeFailedError', async () => {
    const cause = new Error('boom')
    // eslint-disable-next-line require-yield
    const failing = fakeDecoder('failing', ['wav'], async function* () {
        await Promise.resolve()
        throw cause
    })
    await assert.rejects(generatePeaks(wavBytes, { decoder: failing }), (error: unknown) => {
        assert.ok(error instanceof DecodeFailedError)
        assert.equal(error.decoder, 'failing')
        assert.equal(error.cause, cause)
        assert.match(error.message, /boom/)
        return true
    })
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
