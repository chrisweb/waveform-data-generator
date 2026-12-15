import { decoder as createWavDecoder } from '@audio/decode-wav'
import { MPEGDecoder } from 'mpg123-decoder'
import { DecodeFailedError } from '../errors.js'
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

// mpg123 decodes what it can and reports the frames it could not decode;
// when they are more than the decoded frames, the data is no mp3 (or
// damaged beyond use), its peaks would be invented
function checkErrors(errors: number, frames: number, end: boolean): void {
    // stop early when it is clear, mpg123 prints every error on the console
    if (errors > frames && (end || errors > 16)) {
        throw new DecodeFailedError('builtin', `the mp3 data is damaged or no mp3, ${String(errors)} frames could not be decoded`)
    }
}

async function* decodeMp3(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<DecodedChunk> {
    const mpeg = new MPEGDecoder()
    await mpeg.ready
    let errors = 0
    let frames = 0
    try {
        // mpg123 accepts chunks of any size, frames split between two chunks included
        for await (const chunk of bytes) {
            const decoded = mpeg.decode(chunk)
            errors += decoded.errors.length
            // an mpeg 1 layer 3 frame has 1152 samples
            frames += decoded.samplesDecoded / 1152
            checkErrors(errors, frames, false)
            if (decoded.samplesDecoded > 0) {
                yield toChunk(decoded.channelData, decoded.samplesDecoded, decoded.sampleRate)
            }
        }
        checkErrors(errors, frames, true)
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
