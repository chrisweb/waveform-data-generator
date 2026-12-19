import assert from 'node:assert/strict'
import test from 'node:test'
import { readFloatWavStream } from '../src/decoders/wav-stream.js'
import { DecoderUnavailableError } from '../src/errors.js'
import type { DecodedChunk } from '../src/types.js'
import { chunksOf } from './helpers.js'

// the header ffmpeg writes to a pipe for 32-bit float stereo at 44100 Hz:
// the sizes are 0xFFFFFFFF, ffmpeg can not seek back to fill them in
const ffmpegHeader = hex('52 49 46 46 ff ff ff ff 57 41 56 45 66 6d 74 20 12 00 00 00 03 00 02 00 44 ac 00 00 20 62 05 00 08 00 20 00 00 00 64 61 74 61 ff ff ff ff')

function hex(text: string): number[] {
    return text.split(' ').map(byte => parseInt(byte, 16))
}

function floats(...values: number[]): number[] {
    const bytes = new Uint8Array(values.length * 4)
    const view = new DataView(bytes.buffer)
    values.forEach((value, index) => {
        view.setFloat32(index * 4, value, true)
    })
    return [...bytes]
}

async function read(bytes: Uint8Array, chunkSize: number): Promise<DecodedChunk[]> {
    const chunks: DecodedChunk[] = []
    for await (const chunk of readFloatWavStream(chunksOf(bytes, chunkSize))) {
        chunks.push(chunk)
    }
    return chunks
}

function joined(chunks: DecodedChunk[], channel: number): number[] {
    return chunks.flatMap(chunk => [...(chunk.channelData[channel] as Float32Array)])
}

await test('wav-stream: reads the frames of the stream ffmpeg writes, from chunks of any size', async () => {
    // 3 stereo frames: left 0.5, -0.25, 1 and right -0.5, 0.25, 0
    const stream = new Uint8Array([...ffmpegHeader, ...floats(0.5, -0.5, -0.25, 0.25, 1, 0)])
    for (const chunkSize of [1, 5, stream.length]) {
        const chunks = await read(stream, chunkSize)
        assert.deepEqual(joined(chunks, 0), [0.5, -0.25, 1], `left, chunks of ${String(chunkSize)}`)
        assert.deepEqual(joined(chunks, 1), [-0.5, 0.25, 0], `right, chunks of ${String(chunkSize)}`)
        assert.ok(chunks.every(chunk => chunk.sampleRate === 44100 && chunk.channelData.length === 2))
    }
})

await test('wav-stream: skips the chunks before the data', async () => {
    // a LIST chunk with an odd size (3 bytes and a padding byte) before the data
    const list = hex('4c 49 53 54 03 00 00 00 61 62 63 00')
    const stream = new Uint8Array([...ffmpegHeader.slice(0, 38), ...list, ...ffmpegHeader.slice(38), ...floats(0.5, -0.5)])
    const chunks = await read(stream, 3)
    assert.deepEqual(joined(chunks, 0), [0.5])
    assert.deepEqual(joined(chunks, 1), [-0.5])
})

await test('wav-stream: anything but 32-bit float samples is a DecoderUnavailableError, ffmpeg did not do its work', async () => {
    const integerSamples = new Uint8Array(ffmpegHeader)
    integerSamples[20] = 0x01
    const sixteenBits = new Uint8Array(ffmpegHeader)
    sixteenBits[34] = 0x10
    for (const stream of [integerSamples, sixteenBits]) {
        await assert.rejects(read(stream, 7), (error: unknown) => {
            assert.ok(error instanceof DecoderUnavailableError)
            assert.equal(error.decoder, 'ffmpeg')
            assert.equal(error.fault, 'environment')
            return true
        })
    }
})

await test('wav-stream: the extensible format with float samples is accepted', async () => {
    const extensible = new Uint8Array([...ffmpegHeader, ...floats(0.5, -0.5)])
    extensible[20] = 0xFE
    extensible[21] = 0xFF
    const chunks = await read(extensible, 64)
    assert.deepEqual(joined(chunks, 0), [0.5])
})

await test('wav-stream: a stream that is not a wav or that ends early is a DecoderUnavailableError', async () => {
    const notWav = new TextEncoder().encode('Invalid data found when processing input')
    const endsInHeader = new Uint8Array(ffmpegHeader.slice(0, 30))
    const dataBeforeFormat = new Uint8Array([...ffmpegHeader.slice(0, 12), ...hex('64 61 74 61 ff ff ff ff')])
    for (const stream of [notWav, endsInHeader, dataBeforeFormat, new Uint8Array(0)]) {
        await assert.rejects(read(stream, 4), DecoderUnavailableError)
    }
})
