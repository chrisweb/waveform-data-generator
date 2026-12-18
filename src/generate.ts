import { setImmediate } from 'node:timers/promises'
import { DecodeFailedError, DecoderBugError, errorMessage, InternalError, InvalidArgumentError, NoAudioError, UnsupportedFormatError, WaveformError } from './errors.js'
import { detectFormat, headLength } from './format.js'
import { openInput, peek } from './input.js'
import { resolvePeaksOptions } from './options.js'
import { createPeaksAccumulator, type AudioProblems } from './peaks.js'
import { guardSource } from './source.js'
import type {
    AudioFormat,
    AudioInput,
    DecoderPlugin,
    EncodedAudio,
    GeneratePeaksOptions,
    MixedPeaksResult,
    PeaksResult,
    SeparatePeaksResult,
} from './types.js'

// enough bytes to see an ID3 tag, which tells how many bytes detectFormat needs
const startLength = 10

/** What generatePeaks uses of an AbortSignal; a signal of another realm passes too. */
function isAbortSignal(value: unknown): value is AbortSignal {
    const candidate = value as Partial<AbortSignal> | null
    return typeof candidate?.aborted === 'boolean' && typeof candidate.addEventListener === 'function' && typeof candidate.throwIfAborted === 'function'
}

export function isDecoderPlugin(value: unknown): value is DecoderPlugin {
    const candidate = value as Partial<DecoderPlugin> | null | undefined
    return typeof candidate?.name === 'string' && typeof candidate.canDecode === 'function' && typeof candidate.decode === 'function'
}

function resolveDecoders(decoder: unknown): readonly DecoderPlugin[] {
    const decoders: unknown[] = Array.isArray(decoder) ? decoder : [decoder]
    if (decoders.length === 0 || !decoders.every(isDecoderPlugin)) {
        throw new InvalidArgumentError('decoder', 'decoder has to be a decoder plugin or a list of decoder plugins, like builtinDecoder() or ffmpegDecoder()')
    }
    return decoders
}

/**
 * The errors of this package a plugin throws (of any copy of the package)
 * state their cause, they pass through; anything else breaks the plugin
 * contract: a DecoderBugError.
 */
function decoderError(decoder: DecoderPlugin, error: unknown): WaveformError {
    if (error instanceof WaveformError) {
        return error
    }
    return new DecoderBugError(decoder.name, `the ${decoder.name} decoder failed: ${errorMessage(error)}`, { cause: error })
}

/** Inside generatePeaks the decoder produced the decoded audio: a wrong shape is its bug, samples that are not numbers damaged audio. */
function decoderProblems(decoder: DecoderPlugin): AudioProblems {
    return {
        shape: message => new DecoderBugError(decoder.name, `the ${decoder.name} decoder gave decoded audio of the wrong shape: ${message}`),
        samples: message => new DecodeFailedError(decoder.name, message),
    }
}

function chooseDecoder(decoders: readonly DecoderPlugin[], format: AudioFormat | undefined): DecoderPlugin {
    for (const decoder of decoders) {
        let canDecode: boolean
        try {
            canDecode = decoder.canDecode(format)
        } catch (error) {
            throw decoderError(decoder, error)
        }
        if (canDecode) {
            return decoder
        }
    }
    throw new UnsupportedFormatError(format, decoders.map(decoder => decoder.name))
}

async function decode(source: AsyncIterable<Uint8Array>, path: string | undefined, decoders: readonly DecoderPlugin[], options: GeneratePeaksOptions): Promise<PeaksResult> {
    const { signal } = options
    const start = await peek(source, startLength)
    const { head, bytes } = await peek(start.bytes, headLength(start.head))
    if (head.length === 0) {
        throw new NoAudioError('the input is empty')
    }
    const format = detectFormat(head)
    const decoder = chooseDecoder(decoders, format)
    const accumulator = createPeaksAccumulator(resolvePeaksOptions(options), decoderProblems(decoder))
    const input: EncodedAudio = path === undefined ? { bytes } : { bytes, path }
    try {
        // leaving the loop early (an error or an abort) closes the decoder
        for await (const chunk of decoder.decode(input, signal === undefined ? { format } : { format, signal })) {
            accumulator.add(chunk)
            // lets timers run (like the one of AbortSignal.timeout), also
            // when the audio comes from memory and decoding never waits
            await setImmediate()
            signal?.throwIfAborted()
        }
    } catch (error) {
        if (signal?.aborted === true) {
            throw error
        }
        throw decoderError(decoder, error)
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
    // invalid options get reported before anything gets read; JavaScript
    // callers can leave the options out
    const checkedOptions = options as GeneratePeaksOptions | undefined
    resolvePeaksOptions(checkedOptions)
    const decoders = resolveDecoders(checkedOptions?.decoder)
    const { signal } = options
    if (signal !== undefined && !isAbortSignal(signal)) {
        // a common mistake: the AbortController instead of its signal
        throw new InvalidArgumentError('signal', 'signal has to be an AbortSignal, like controller.signal or AbortSignal.timeout(ms)')
    }
    try {
        const encoded = await openInput(input, signal)
        const source = guardSource(encoded.bytes, signal)
        // the decoder may not have read it all (ffmpeg reads paths itself,
        // an unsupported format, an error): release the file, download or stream
        return await decode(source, encoded.path, decoders, options).finally(() => source.return(undefined))
    } catch (error) {
        // whatever stopped because of the abort, the reason is the answer
        if (signal?.aborted === true) {
            throw signal.reason
        }
        if (error instanceof WaveformError) {
            throw error
        }
        // every error has a fault: anything else is a bug of this package
        throw new InternalError(`an unexpected error, please report it: ${String(error)}`, { cause: error })
    }
}
