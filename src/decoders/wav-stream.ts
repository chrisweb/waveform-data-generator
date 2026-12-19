import { DecoderUnavailableError } from '../errors.js'
import type { DecodedChunk } from '../types.js'

interface WavHeader {
    channels: number
    sampleRate: number
}

const ieeeFloat = 3
const extensible = 0xFFFE

function text(bytes: Uint8Array, offset: number): string {
    return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}

function fail(message: string): never {
    // only reached when ffmpeg succeeded (a failed ffmpeg's explanation wins):
    // the program is no ffmpeg, or ffmpeg did not do its work
    throw new DecoderUnavailableError('ffmpeg', `the output of ffmpeg ${message}`)
}

/**
 * Reads the header, returns undefined when more bytes are needed. The sizes
 * of the RIFF and data chunks are ignored: ffmpeg can not seek back in a pipe
 * to fill them in, it writes 0xFFFFFFFF.
 */
function readHeader(bytes: Uint8Array): { header: WavHeader, dataOffset: number } | undefined {
    if (bytes.length < 12) {
        return undefined
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (text(bytes, 0) !== 'RIFF' || text(bytes, 8) !== 'WAVE') {
        fail('is not a wav stream')
    }
    let header: WavHeader | undefined
    let offset = 12
    while (offset + 8 <= bytes.length) {
        const id = text(bytes, offset)
        if (id === 'data') {
            if (header === undefined) {
                fail('has its samples before their format')
            }
            return { header, dataOffset: offset + 8 }
        }
        const size = view.getUint32(offset + 4, true)
        if (id === 'fmt ') {
            if (offset + 8 + 16 > bytes.length) {
                return undefined
            }
            const format = view.getUint16(offset + 8, true)
            const bits = view.getUint16(offset + 22, true)
            if ((format !== ieeeFloat && format !== extensible) || bits !== 32) {
                fail(`has ${String(bits)}-bit samples in the format ${String(format)}, not 32-bit float`)
            }
            header = { channels: view.getUint16(offset + 10, true), sampleRate: view.getUint32(offset + 12, true) }
        }
        // chunks are padded to an even size
        offset += 8 + size + (size % 2)
    }
    return undefined
}

function deinterleave(bytes: Uint8Array, frames: number, header: WavHeader): DecodedChunk {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const channelData = Array.from({ length: header.channels }, () => new Float32Array(frames))
    for (let frame = 0; frame < frames; frame++) {
        channelData.forEach((channel, index) => {
            channel[frame] = view.getFloat32((frame * header.channels + index) * 4, true)
        })
    }
    return { channelData, sampleRate: header.sampleRate }
}

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
    const result = new Uint8Array(first.length + second.length)
    result.set(first)
    result.set(second, first.length)
    return result
}

/**
 * Reads the 32-bit float WAV stream ffmpeg writes to a pipe, chunk by chunk;
 * the bytes of a sample split between two chunks carry over.
 */
export async function* readFloatWavStream(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<DecodedChunk> {
    let pending: Uint8Array = new Uint8Array(0)
    let header: WavHeader | undefined
    for await (const chunk of bytes) {
        pending = concat(pending, chunk)
        if (header === undefined) {
            const read = readHeader(pending)
            if (read === undefined) {
                continue
            }
            header = read.header
            pending = pending.subarray(read.dataOffset)
        }
        const frameSize = header.channels * 4
        const frames = Math.floor(pending.length / frameSize)
        if (frames > 0) {
            yield deinterleave(pending, frames, header)
            pending = pending.slice(frames * frameSize)
        }
    }
    if (header === undefined) {
        fail('ended before its header was complete')
    }
}
