import { decoder as createWavDecoder } from '@audio/decode-wav'
import { MPEGDecoder } from 'mpg123-decoder'
import type { DecodedChunk, DecoderPlugin, DecodeOptions, EncodedAudio } from '../types.js'

function toChunk(channelData: readonly Float32Array[], samples: number, sampleRate: number): DecodedChunk {
    return { channelData: channelData.map(channel => channel.subarray(0, samples)), sampleRate }
}

async function* decodeWav(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<DecodedChunk> {
    // a streaming decoder: the file never has to be in memory as a whole
    const wav = createWavDecoder()
    try {
        // every complete sample gets decoded right away; flush() would only
        // drop the bytes of an incomplete last sample, so it is not needed
        for await (const chunk of bytes) {
            const decoded = wav.decode(chunk)
            const samples = decoded.channelData[0]?.length ?? 0
            if (samples > 0) {
                yield toChunk(decoded.channelData, samples, decoded.sampleRate)
            }
        }
    } finally {
        wav.free()
    }
}

async function* decodeMp3(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<DecodedChunk> {
    const mpeg = new MPEGDecoder()
    await mpeg.ready
    try {
        // mpg123 accepts chunks of any size, frames split between two chunks included
        for await (const chunk of bytes) {
            const decoded = mpeg.decode(chunk)
            if (decoded.samplesDecoded > 0) {
                yield toChunk(decoded.channelData, decoded.samplesDecoded, decoded.sampleRate)
            }
        }
    } finally {
        mpeg.free()
    }
}

/**
 * Decodes WAV (with @audio/decode-wav) and MP3 (with mpg123-decoder, which is
 * WebAssembly) in-process, chunk by chunk; it needs no ffmpeg. Errors of the
 * two libraries get reported as a DecodeFailedError by generatePeaks.
 */
export function builtinDecoder(): DecoderPlugin {
    return {
        name: 'builtin',
        canDecode: format => format === 'wav' || format === 'mp3',
        decode: (input: EncodedAudio, options: DecodeOptions) => (options.format === 'wav' ? decodeWav(input.bytes) : decodeMp3(input.bytes)),
    }
}
