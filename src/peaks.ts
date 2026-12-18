import { InternalError, InvalidArgumentError, NoAudioError, NotEnoughSamplesError, WaveformError } from './errors.js'
import { resolvePeaksOptions, type ResolvedPeaksOptions } from './options.js'
import type { DecodedAudio, DecodedChunk, MixedPeaksResult, PeaksOptions, PeaksResult, SeparatePeaksResult } from './types.js'

/** Folds decoded audio, chunk by chunk, into peaks. */
export interface PeaksAccumulator {
    add(chunk: DecodedChunk): void
    finish(): PeaksResult
}

// the length of the audio is only known at the end, so the samples get
// summed up in fine windows right away; once there are too many fine windows,
// neighbouring pairs get merged, which keeps the memory needed flat (2 MB per
// measured channel); at the end, a fine window on the boundary of two peaks
// gets split between them in proportion, at least 64 fine windows per peak
// keep the difference to exact peak windows far below 1
const minimumWindowLimit = 262144
const windowsPerPeak = 64
const initialCapacity = 1024

function mixChannels(channelData: readonly Float32Array[], length: number): Float32Array {
    const mixed = new Float32Array(length)
    for (const channel of channelData) {
        for (let index = 0; index < length; index++) {
            // the index is always within both arrays
            mixed[index] = (mixed[index] as number) + (channel[index] as number)
        }
    }
    for (let index = 0; index < length; index++) {
        mixed[index] = (mixed[index] as number) / channelData.length
    }
    return mixed
}

/**
 * Who produced the decoded audio decides whose fault its problems are: the
 * caller of computePeaks, or the decoder inside generatePeaks.
 */
export interface AudioProblems {
    /** decoded audio of the wrong shape: no channel, channels of different lengths, a bad or changing sample rate or channel count */
    shape(message: string): WaveformError
    /** samples that are not numbers (NaN, Infinity) */
    samples(message: string): WaveformError
}

/** The problems of the decoded audio given to computePeaks: the caller's argument. */
export const argumentProblems: AudioProblems = {
    shape: message => new InvalidArgumentError('audio', message),
    samples: message => new InvalidArgumentError('audio', message),
}

export function createPeaksAccumulator(options: ResolvedPeaksOptions, problems: AudioProblems): PeaksAccumulator {
    // an even number
    const windowLimit = Math.max(minimumWindowLimit, options.peaks * windowsPerPeak)
    const measure = options.method === 'average' ? Math.abs : (sample: number) => sample * sample

    let sampleRate = 0
    let channelCount = 0
    // per measured channel (one for mix): the sums of the fine windows, of
    // the absolute samples (average) or of their squares (rms)
    let sums: Float64Array[] = []
    let windowSize = 1
    let windowCount = 0
    // frames in the last fine window
    let filled = 0
    let frames = 0

    function start(chunk: DecodedChunk): void {
        sampleRate = chunk.sampleRate
        channelCount = chunk.channelData.length
        const measured = options.channels === 'mix' ? 1 : channelCount
        sums = Array.from({ length: measured }, () => new Float64Array(initialCapacity))
    }

    function merge(): void {
        const half = windowLimit / 2
        for (const channelSums of sums) {
            for (let index = 0; index < half; index++) {
                channelSums[index] = (channelSums[2 * index] as number) + (channelSums[2 * index + 1] as number)
            }
            channelSums.fill(0, half)
        }
        windowCount = half
        windowSize *= 2
    }

    function grow(): void {
        const capacity = Math.min((sums[0] as Float64Array).length * 2, windowLimit)
        sums = sums.map((channelSums) => {
            const larger = new Float64Array(capacity)
            larger.set(channelSums)
            return larger
        })
    }

    function nextWindow(): void {
        if (windowCount === windowLimit) {
            merge()
        }
        if (windowCount === (sums[0] as Float64Array).length) {
            grow()
        }
        windowCount++
        filled = 0
    }

    function check(chunk: DecodedChunk): void {
        // JavaScript callers and plugins can give anything
        const candidate = chunk as Partial<DecodedChunk> | null | undefined
        if (typeof candidate !== 'object' || candidate === null || !Array.isArray(candidate.channelData)) {
            throw problems.shape('decoded audio has to be an object with channelData, a list of channels (Float32Array), and sampleRate')
        }
        const channels: unknown[] = candidate.channelData
        if (channels.some(channel => typeof (channel as { length?: unknown } | null)?.length !== 'number')) {
            throw problems.shape('every channel has to be a list of samples (Float32Array)')
        }
        const first = chunk.channelData[0]
        if (first === undefined) {
            throw problems.shape('decoded audio needs at least one channel')
        }
        if (!Number.isFinite(chunk.sampleRate) || chunk.sampleRate <= 0) {
            throw problems.shape(`the sample rate has to be a positive number, got ${String(chunk.sampleRate)}`)
        }
        if (chunk.channelData.some(channel => channel.length !== first.length)) {
            throw problems.shape('every channel needs the same number of samples')
        }
        if (channelCount !== 0 && (chunk.sampleRate !== sampleRate || chunk.channelData.length !== channelCount)) {
            throw problems.shape('every chunk needs the sample rate and the number of channels of the first chunk')
        }
    }

    function add(chunk: DecodedChunk): void {
        check(chunk)
        if (channelCount === 0) {
            start(chunk)
        }
        const length = (chunk.channelData[0] as Float32Array).length
        const sources = options.channels === 'mix' && channelCount > 1 ? [mixChannels(chunk.channelData, length)] : chunk.channelData
        let index = 0
        while (index < length) {
            if (windowCount === 0 || filled === windowSize) {
                nextWindow()
            }
            const take = Math.min(windowSize - filled, length - index)
            const window = windowCount - 1
            sources.forEach((source, measured) => {
                let sum = 0
                for (let frame = index; frame < index + take; frame++) {
                    sum += measure(source[frame] as number)
                }
                const channelSums = sums[measured] as Float64Array
                channelSums[window] = (channelSums[window] as number) + sum
            })
            filled += take
            index += take
            frames += take
        }
    }

    function finish(): PeaksResult {
        if (frames === 0) {
            throw new NoAudioError('the audio has no samples')
        }
        if (frames < options.peaks) {
            throw new NotEnoughSamplesError(frames, options.peaks)
        }
        // every peak gets the same number of frames, like in version 1, the
        // frames after the last whole peak are dropped
        const peakSize = Math.floor(frames / options.peaks)
        const lastFrame = options.peaks * peakSize
        const peakSums = sums.map(() => new Float64Array(options.peaks))
        const peakFrames = new Float64Array(options.peaks)
        for (let window = 0; window < windowCount; window++) {
            const firstFrame = window * windowSize
            if (firstFrame >= lastFrame) {
                break
            }
            const size = window === windowCount - 1 ? filled : windowSize
            const endFrame = firstFrame + size
            // a window on the boundary of two peaks gets split between them,
            // in proportion to the frames each of them covers
            for (let peak = Math.floor(firstFrame / peakSize); peak < options.peaks && peak * peakSize < endFrame; peak++) {
                const overlap = Math.min(endFrame, (peak + 1) * peakSize) - Math.max(firstFrame, peak * peakSize)
                peakFrames[peak] = (peakFrames[peak] as number) + overlap
                sums.forEach((channelSums, measured) => {
                    const target = peakSums[measured] as Float64Array
                    target[peak] = (target[peak] as number) + (channelSums[window] as number) * overlap / size
                })
            }
        }
        const values = peakSums.map(channelSums => Array.from(channelSums, (sum, peak) => {
            const mean = sum / (peakFrames[peak] as number)
            return options.method === 'average' ? mean : Math.sqrt(mean)
        }))
        let loudest = 0
        for (const channelValues of values) {
            for (const value of channelValues) {
                // NaN or Infinity come from samples that are no numbers
                if (!Number.isFinite(value)) {
                    throw problems.samples('the decoded audio has samples that are not numbers (NaN or Infinity)')
                }
                loudest = Math.max(loudest, value)
            }
        }
        const peaks = values.map(channelValues => channelValues.map(value => (loudest === 0 ? 0 : Math.round(value / loudest * 100))))
        const description = { duration: frames / sampleRate, sampleRate, channelCount }
        if (options.channels === 'mix') {
            return { ...description, channels: 'mix', peaks: peaks[0] as number[] }
        }
        return { ...description, channels: 'separate', peaks }
    }

    return { add, finish }
}

/**
 * Computes the peaks of audio that is already decoded, synchronously.
 */
export function computePeaks(audio: DecodedAudio, options: PeaksOptions & { channels: 'separate' }): SeparatePeaksResult
export function computePeaks(audio: DecodedAudio, options?: PeaksOptions & { channels?: 'mix' }): MixedPeaksResult
export function computePeaks(audio: DecodedAudio, options?: PeaksOptions): PeaksResult
export function computePeaks(audio: DecodedAudio, options?: PeaksOptions): PeaksResult {
    const accumulator = createPeaksAccumulator(resolvePeaksOptions(options), argumentProblems)
    try {
        accumulator.add(audio)
        return accumulator.finish()
    } catch (error) {
        if (error instanceof WaveformError) {
            throw error
        }
        throw new InternalError(`an unexpected error, please report it: ${String(error)}`, { cause: error })
    }
}
