import { DecodeFailedError, InvalidOptionError, NoAudioError, UnsupportedFormatError, WaveformError } from './errors.js'
import { detectFormat } from './format.js'
import { openInput, peek } from './input.js'
import { resolvePeaksOptions } from './options.js'
import { createPeaksAccumulator } from './peaks.js'
import type {
    AudioInput,
    DecoderPlugin,
    EncodedAudio,
    GeneratePeaksOptions,
    MixedPeaksResult,
    PeaksResult,
    SeparatePeaksResult,
} from './types.js'

// enough bytes to recognize every format detectFormat knows
const headLength = 12

export function isDecoderPlugin(value: unknown): value is DecoderPlugin {
    const candidate = value as Partial<DecoderPlugin> | null | undefined
    return typeof candidate?.name === 'string' && typeof candidate.canDecode === 'function' && typeof candidate.decode === 'function'
}

function resolveDecoders(decoder: unknown): readonly DecoderPlugin[] {
    const decoders: unknown[] = Array.isArray(decoder) ? decoder : [decoder]
    if (decoders.length === 0 || !decoders.every(isDecoderPlugin)) {
        throw new InvalidOptionError('decoder', 'decoder has to be a decoder plugin or a list of decoder plugins, like builtinDecoder() or ffmpegDecoder()')
    }
    return decoders
}

async function decode(encoded: EncodedAudio, decoders: readonly DecoderPlugin[], options: GeneratePeaksOptions): Promise<PeaksResult> {
    const { signal } = options
    const accumulator = createPeaksAccumulator(resolvePeaksOptions(options))
    const { head, bytes } = await peek(encoded.bytes, headLength)
    if (head.length === 0) {
        throw new NoAudioError('the input is empty')
    }
    const format = detectFormat(head)
    const decoder = decoders.find(candidate => candidate.canDecode(format))
    if (decoder === undefined) {
        throw new UnsupportedFormatError(format, decoders.map(candidate => candidate.name))
    }
    const input: EncodedAudio = encoded.path === undefined ? { bytes } : { bytes, path: encoded.path }
    try {
        // leaving the loop early (an error or an abort) closes the decoder
        for await (const chunk of decoder.decode(input, signal === undefined ? { format } : { format, signal })) {
            signal?.throwIfAborted()
            accumulator.add(chunk)
        }
    } catch (error) {
        if (error instanceof WaveformError || signal?.aborted === true) {
            throw error
        }
        const message = error instanceof Error ? error.message : String(error)
        throw new DecodeFailedError(decoder.name, `the ${decoder.name} decoder failed: ${message}`, { cause: error })
    }
    return accumulator.finish()
}

/**
 * Computes the peaks of an audio file, decoded with the decoder plugin (or the
 * first of the decoder plugins) that can decode its format.
 */
export function generatePeaks(input: AudioInput, options: GeneratePeaksOptions & { channels: 'separate' }): Promise<SeparatePeaksResult>
export function generatePeaks(input: AudioInput, options: GeneratePeaksOptions & { channels?: 'mix' }): Promise<MixedPeaksResult>
export function generatePeaks(input: AudioInput, options: GeneratePeaksOptions): Promise<PeaksResult>
export async function generatePeaks(input: AudioInput, options: GeneratePeaksOptions): Promise<PeaksResult> {
    // invalid options get reported before anything gets read
    resolvePeaksOptions(options)
    const decoders = resolveDecoders(options.decoder)
    const { signal } = options
    try {
        const encoded = await openInput(input, signal)
        return await decode(encoded, decoders, options)
    } catch (error) {
        // whatever stopped because of the abort, the reason is the answer
        if (signal?.aborted === true) {
            throw signal.reason
        }
        throw error
    }
}
