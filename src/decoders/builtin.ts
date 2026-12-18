import { decoder as createWavDecoder } from '@audio/decode-wav'
import { MPEGDecoder } from 'mpg123-decoder'
import { DecodeFailedError, errorMessage } from '../errors.js'
import { id3TagLength } from '../format.js'
import type { DecodedChunk, DecoderPlugin, DecodeOptions, EncodedAudio } from '../types.js'

/**
 * Runs a call into one of the two decoding libraries: what they throw is
 * about the data (an mp3 or wav they can not decode), the input's fault.
 * Errors of reading the input do not pass here, they keep their own class.
 */
function decodeWith<T>(format: string, decode: () => T): T {
    try {
        return decode()
    } catch (error) {
        throw new DecodeFailedError('builtin', `the ${format} data can not be decoded: ${errorMessage(error)}`, { cause: error })
    }
}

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
            const decoded = decodeWith('wav', () => wav.decode(chunk))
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

/** The channel mode is in the two highest bits of the 4th byte of a frame header, 3 is mono. */
function isMono(modeByte: number): boolean {
    return modeByte >> 6 === 3
}

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
    const result = new Uint8Array(first.length + second.length)
    result.set(first)
    result.set(second, first.length)
    return result
}

async function* decodeMp3(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<DecodedChunk> {
    const mpeg = new MPEGDecoder()
    await mpeg.ready
    let errors = 0
    let frames = 0
    // mpg123 always decodes to two channels, a mono mp3 gets two identical
    // ones; the header of the first frame (behind an ID3 tag, which can be
    // large) tells whether it is mono: only its position gets tracked
    let start: Uint8Array = new Uint8Array(0)
    let seen = 0
    let mono: boolean | undefined
    try {
        // mpg123 accepts chunks of any size, frames split between two chunks included
        for await (const chunk of bytes) {
            if (mono === undefined) {
                start = concat(start, chunk.subarray(0, 10 - start.length))
                if (start.length === 10) {
                    const modePosition = id3TagLength(start) + 3
                    if (modePosition < 10) {
                        mono = isMono(start[modePosition] as number)
                    } else if (modePosition < seen + chunk.length) {
                        mono = isMono(chunk[modePosition - seen] as number)
                    }
                }
            }
            seen += chunk.length
            const decoded = decodeWith('mp3', () => mpeg.decode(chunk))
            errors += decoded.errors.length
            // an mpeg 1 layer 3 frame has 1152 samples
            frames += decoded.samplesDecoded / 1152
            checkErrors(errors, frames, false)
            if (decoded.samplesDecoded > 0) {
                const channelData = mono === true ? decoded.channelData.slice(0, 1) : decoded.channelData
                yield toChunk(channelData, decoded.samplesDecoded, decoded.sampleRate)
            }
        }
        checkErrors(errors, frames, true)
    } finally {
        mpeg.free()
    }
}

/**
 * Decodes WAV (with @audio/decode-wav) and MP3 (with mpg123-decoder, which is
 * WebAssembly) in-process, chunk by chunk; it needs no ffmpeg. What the two
 * libraries throw is a DecodeFailedError: data they can not decode.
 */
export function builtinDecoder(): DecoderPlugin {
    return {
        name: 'builtin',
        canDecode: format => format === 'wav' || format === 'mp3',
        decode: (input: EncodedAudio, options: DecodeOptions) => (options.format === 'wav' ? decodeWav(input.bytes) : decodeMp3(input.bytes)),
    }
}
