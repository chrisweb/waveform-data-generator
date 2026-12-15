import { InvalidInputError, NoAudioError, NotEnoughSamplesError } from './errors.js'
import { resolvePeaksOptions, type ResolvedPeaksOptions } from './options.js'
import type { DecodedAudio, DecodedChunk, MixedPeaksResult, PeaksOptions, PeaksResult, SeparatePeaksResult } from './types.js'

/** Folds decoded audio, chunk by chunk, into peaks. */
export interface PeaksAccumulator {
    add(chunk: DecodedChunk): void
    finish(): PeaksResult
}

// the length of the audio is only known at the end, so the samples get
// summed up in fine windows right away; once there are too many fine windows,
// neighbouring pairs get merged, which keeps the memory needed flat
const minimumWindowLimit = 65536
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

export function createPeaksAccumulator(options: ResolvedPeaksOptions): PeaksAccumulator {
    // an even number, at least 16 fine windows for each peak
    const windowLimit = Math.max(minimumWindowLimit, options.peaks * 16)

    let sampleRate = 0
    let channelCount = 0
    // per measured channel (one for mix): the sums of the fine windows
    let sumAbs: Float64Array[] = []
    let sumSquares: Float64Array[] = []
    let windowSize = 1
    let windowCount = 0
    // frames in the last fine window
    let filled = 0
    let frames = 0

    function start(chunk: DecodedChunk): void {
        sampleRate = chunk.sampleRate
        channelCount = chunk.channelData.length
        const measured = options.channels === 'mix' ? 1 : channelCount
        const capacity = Math.min(initialCapacity, windowLimit)
        sumAbs = Array.from({ length: measured }, () => new Float64Array(capacity))
        sumSquares = Array.from({ length: measured }, () => new Float64Array(capacity))
    }

    function merge(): void {
        const half = windowLimit / 2
        for (const sums of [...sumAbs, ...sumSquares]) {
            for (let index = 0; index < half; index++) {
                sums[index] = (sums[2 * index] as number) + (sums[2 * index + 1] as number)
            }
            sums.fill(0, half)
        }
        windowCount = half
        windowSize *= 2
    }

    function grow(): void {
        const capacity = Math.min((sumAbs[0] as Float64Array).length * 2, windowLimit)
        const enlarge = (sums: Float64Array): Float64Array => {
            const larger = new Float64Array(capacity)
            larger.set(sums)
            return larger
        }
        sumAbs = sumAbs.map(enlarge)
        sumSquares = sumSquares.map(enlarge)
    }

    function nextWindow(): void {
        if (windowCount === windowLimit) {
            merge()
        }
        if (windowCount === (sumAbs[0] as Float64Array).length) {
            grow()
        }
        windowCount++
        filled = 0
    }

    function check(chunk: DecodedChunk): void {
        const first = chunk.channelData[0]
        if (first === undefined) {
            throw new InvalidInputError('decoded audio needs at least one channel')
        }
        if (!Number.isFinite(chunk.sampleRate) || chunk.sampleRate <= 0) {
            throw new InvalidInputError(`the sample rate has to be a positive number, got ${String(chunk.sampleRate)}`)
        }
        if (chunk.channelData.some(channel => channel.length !== first.length)) {
            throw new InvalidInputError('every channel needs the same number of samples')
        }
        if (channelCount !== 0 && (chunk.sampleRate !== sampleRate || chunk.channelData.length !== channelCount)) {
            throw new InvalidInputError('every chunk needs the sample rate and the number of channels of the first chunk')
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
                let abs = 0
                let squares = 0
                for (let frame = index; frame < index + take; frame++) {
                    const sample = source[frame] as number
                    abs += Math.abs(sample)
                    squares += sample * sample
                }
                const sumsAbs = sumAbs[measured] as Float64Array
                const sumsSquares = sumSquares[measured] as Float64Array
                sumsAbs[window] = (sumsAbs[window] as number) + abs
                sumsSquares[window] = (sumsSquares[window] as number) + squares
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
        const sums = options.method === 'average' ? sumAbs : sumSquares
        const peakSums = sums.map(() => new Float64Array(options.peaks))
        const peakFrames = new Float64Array(options.peaks)
        for (let window = 0; window < windowCount; window++) {
            const firstFrame = window * windowSize
            if (firstFrame >= lastFrame) {
                break
            }
            const peak = Math.floor(firstFrame / peakSize)
            peakFrames[peak] = (peakFrames[peak] as number) + (window === windowCount - 1 ? filled : windowSize)
            sums.forEach((channelSums, measured) => {
                const target = peakSums[measured] as Float64Array
                target[peak] = (target[peak] as number) + (channelSums[window] as number)
            })
        }
        const values = peakSums.map(channelSums => Array.from(channelSums, (sum, peak) => {
            const mean = sum / (peakFrames[peak] as number)
            return options.method === 'average' ? mean : Math.sqrt(mean)
        }))
        const loudest = Math.max(...values.map(channelValues => Math.max(...channelValues)))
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
export function computePeaks(audio: DecodedAudio, options?: PeaksOptions): MixedPeaksResult
export function computePeaks(audio: DecodedAudio, options?: PeaksOptions): PeaksResult {
    const accumulator = createPeaksAccumulator(resolvePeaksOptions(options))
    accumulator.add(audio)
    return accumulator.finish()
}
