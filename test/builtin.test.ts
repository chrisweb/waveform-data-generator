import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { MPEGDecoder } from 'mpg123-decoder'
import { builtinDecoder } from '../src/decoders/builtin.js'
import { DecodeFailedError, NoAudioError } from '../src/errors.js'
import { generatePeaks } from '../src/generate.js'
import { assertPeaksClose, chunksOf, createWav, demoTrackPath, readFixturePeaks, withTemporaryDirectory } from './helpers.js'
import { holoarcadePeaks } from './reference/holoarcade.js'

const decoder = builtinDecoder()
const demoBytes = new Uint8Array(await readFile(demoTrackPath))

await test('builtin: decodes a 16 bit wav', async () => {
    const wav = createWav([[3277, -3277, 6554, -6554, 9830, -9830, 13107, -13107, 16384, -16384]])
    const result = await generatePeaks(wav, { decoder, peaks: 5 })
    assert.deepEqual(result.peaks, [20, 40, 60, 80, 100])
    assert.equal(result.sampleRate, 44100)
})

const threeChannels = createWav([
    [0.5, 0.5, 0.5, 0.5],
    [0.25, -0.25, 0.25, -0.25],
    [0, 0, 1, 1],
], { format: 'float32' })

await test('builtin: measures every channel of a 3-channel wav with separate channels', async () => {
    const result = await generatePeaks(threeChannels, { decoder, peaks: 2, channels: 'separate' })
    assert.equal(result.channelCount, 3)
    assert.deepEqual(result.peaks, [[50, 50], [25, 25], [0, 100]])
})

await test('builtin: mixes the channels of a 3-channel wav sample by sample', async () => {
    // frame means 0.25, 0.0833, 0.5833, 0.4167: peaks 0.1667 and 0.5
    const result = await generatePeaks(threeChannels, { decoder, peaks: 2 })
    assert.deepEqual(result.peaks, [33, 100])
})

await test('builtin: a wav in 1-byte chunks gives the same peaks as the whole file', async () => {
    const wav = createWav([Array.from({ length: 500 }, (_, index) => Math.round(Math.sin(index / 7) * 20000))])
    const whole = await generatePeaks(wav, { decoder, peaks: 50 })
    const chunked = await generatePeaks(chunksOf(wav, 1), { decoder, peaks: 50 })
    assert.deepEqual(chunked, whole)
})

await test('builtin: the peaks of the demo song stay within 1 of version 1', async () => {
    const result = await generatePeaks(demoTrackPath, { decoder })
    assertPeaksClose(result.peaks, await readFixturePeaks('demo-mono-44100.json'))
    assert.equal(result.channelCount, 2)
    assert.equal(result.sampleRate, 44100)
    assert.ok(Math.abs(result.duration - 272.9077) < 0.001, `duration ${String(result.duration)}`)
})

await test('builtin: the rms peaks of the demo song stay within 1 of holoarcade', async () => {
    const mpeg = new MPEGDecoder()
    await mpeg.ready
    const decoded = mpeg.decode(demoBytes)
    mpeg.free()
    const channelData = decoded.channelData.map(channel => channel.subarray(0, decoded.samplesDecoded))
    const result = await generatePeaks(demoTrackPath, { decoder, method: 'rms' })
    assertPeaksClose(result.peaks, holoarcadePeaks(channelData, 200))
})

await test('builtin: the rms peaks of a wav stay within 1 of holoarcade', async () => {
    // 3 seconds of a 440 Hz sine that gets louder
    const samples = Float32Array.from({ length: 3 * 44100 }, (_, index) => Math.sin(2 * Math.PI * 440 * index / 44100) * (index / (3 * 44100)))
    const wav = createWav([Array.from(samples)], { format: 'float32' })
    const result = await generatePeaks(wav, { decoder, method: 'rms' })
    assertPeaksClose(result.peaks, holoarcadePeaks([samples], 200))
})

await test('builtin: mp3 in 7-byte chunks gives exactly the peaks of the whole bytes', async () => {
    // the first 300 KB of the demo song, about 18 seconds
    const mp3 = demoBytes.slice(0, 300_000)
    const whole = await generatePeaks(mp3, { decoder, peaks: 100 })
    const fromChunks = await generatePeaks(chunksOf(mp3, 7), { decoder, peaks: 100 })
    assert.deepEqual(fromChunks, whole)
})

await test('builtin: a wav without samples is a NoAudioError', async () => {
    await assert.rejects(generatePeaks(createWav([[]]), { decoder }), NoAudioError)
})

await test('builtin: a wav in a format the decoder does not know is a DecodeFailedError of the builtin decoder', async () => {
    const wav = createWav([[1, 2, 3, 4]])
    // format code 0x63 instead of 1 (pcm)
    new DataView(wav.buffer).setUint16(20, 0x63, true)
    await assert.rejects(generatePeaks(wav, { decoder }), (error: unknown) => {
        assert.ok(error instanceof DecodeFailedError)
        assert.equal(error.decoder, 'builtin')
        assert.equal(error.fault, 'input')
        // the error of @audio/decode-wav
        assert.ok(error.cause instanceof Error)
        assert.match(error.message, /^the wav data can not be decoded: /)
        return true
    })
})

await test('builtin: only decodes wav and mp3', () => {
    assert.equal(decoder.name, 'builtin')
    assert.equal(decoder.canDecode('wav'), true)
    assert.equal(decoder.canDecode('mp3'), true)
    assert.equal(decoder.canDecode('ogg'), false)
    assert.equal(decoder.canDecode('mp4'), false)
    assert.equal(decoder.canDecode(undefined), false)
})

function randomBytes(length: number, seed: number): Uint8Array {
    let state = seed
    return Uint8Array.from({ length }, () => (state = (state * 1103515245 + 12345) % 2147483648) & 255)
}

await test('builtin: random data behind an mp3 frame header is a DecodeFailedError, not invented peaks', async () => {
    // long enough to stop early, and short enough to only be noticed at the end
    for (const length of [2_000_000, 3000]) {
        const bytes = randomBytes(length, length)
        bytes.set([0xFF, 0xFB, 0x90, 0x64])
        await assert.rejects(generatePeaks(bytes, { decoder }), (error: unknown) => {
            assert.ok(error instanceof DecodeFailedError)
            assert.equal(error.decoder, 'builtin')
            return true
        })
    }
})

await test('builtin: an mp3 with a little damage still gets decoded', async () => {
    const damaged = demoBytes.slice()
    damaged.set(randomBytes(2000, 1), 1_000_000)
    // the damaged part sounds different, but the song is still there
    const result = await generatePeaks(damaged, { decoder })
    assert.equal(result.peaks.length, 200)
    // the damaged frames get skipped: about 0.2 seconds
    assert.ok(Math.abs(result.duration - 272.9) < 1, `duration ${String(result.duration)}`)
})

await test('builtin: a mono mp3 has one channel, with or without an ID3 tag, also when its header arrives in pieces', async () => {
    await withTemporaryDirectory(async (directory) => {
        // ffmpeg writes an ID3 tag before the first frame, unless id3v2_version is 0
        for (const [name, tagArguments] of [['tagged.mp3', []], ['untagged.mp3', ['-id3v2_version', '0']]] as const) {
            const mp3Path = join(directory, name)
            execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '1', '-c:a', 'libmp3lame', ...tagArguments, mp3Path])
            const mp3 = new Uint8Array(await readFile(mp3Path))
            assert.equal(mp3[0] === 0x49, name === 'tagged.mp3', `${name} starts with an ID3 tag`)
            const fromFile = await generatePeaks(mp3Path, { decoder, peaks: 10, channels: 'separate' })
            assert.equal(fromFile.channelCount, 1, name)
            assert.equal(fromFile.peaks.length, 1, name)
            const fromBytes = await generatePeaks(chunksOf(mp3, 1), { decoder, peaks: 10, channels: 'separate' })
            assert.deepEqual(fromBytes, fromFile, name)
        }
    })
})

await test('builtin: declines rf64, which its wav decoder can not read', () => {
    assert.equal(decoder.canDecode('rf64'), false)
})
