import assert from 'node:assert/strict'
import test from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { InternalError, InvalidArgumentError, InvalidOptionError, NoAudioError, NotEnoughSamplesError } from '../src/errors.js'
import { resolvePeaksOptions } from '../src/options.js'
import { argumentProblems, computePeaks, createPeaksAccumulator } from '../src/peaks.js'
import type { DecodedAudio, PeaksMethod, PeaksOptions } from '../src/types.js'

function f32(...values: number[]): Float32Array {
    return Float32Array.from(values)
}

await test('peaks: the average loudness of the samples of each peak, in percent of the loudest peak', () => {
    const result = computePeaks({ channelData: [f32(0.1, -0.1, 0.2, -0.2, 0.3, -0.3, 0.4, -0.4, 0.5, -0.5)], sampleRate: 10 }, { peaks: 5 })
    assert.deepEqual(result.peaks, [20, 40, 60, 80, 100])
})

await test('peaks: the root mean square of the samples of each peak with the rms method', () => {
    const result = computePeaks({ channelData: [f32(0.3, -0.4, 0.6, -0.8)], sampleRate: 4 }, { peaks: 2, method: 'rms' })
    assert.deepEqual(result.peaks, [50, 100])
})

await test('peaks: one sample per peak when there are exactly as many samples as peaks', () => {
    const result = computePeaks({ channelData: [f32(0.1, 0.2, 0.3, 0.4, 0.5)], sampleRate: 5 }, { peaks: 5 })
    assert.deepEqual(result.peaks, [20, 40, 60, 80, 100])
})

await test('peaks: the samples after the last whole peak are dropped', () => {
    const result = computePeaks({ channelData: [f32(0.1, 0.1, 0.2, 0.2, 0.3, 0.3, 0.4, 0.4, 0.5, 0.5, 1)], sampleRate: 11 }, { peaks: 5 })
    assert.deepEqual(result.peaks, [20, 40, 60, 80, 100])
})

await test('peaks: a silent track gives zeros', () => {
    const result = computePeaks({ channelData: [new Float32Array(10)], sampleRate: 10 }, { peaks: 5 })
    assert.deepEqual(result.peaks, [0, 0, 0, 0, 0])
})

await test('peaks: mix averages the channels sample by sample, opposite samples cancel out', () => {
    const result = computePeaks({ channelData: [f32(0.2, 0.2), f32(0, -0.2)], sampleRate: 2 }, { peaks: 2 })
    assert.equal(result.channels, 'mix')
    assert.deepEqual(result.peaks, [100, 0])
})

await test('peaks: separate measures every channel, against the loudest peak of all channels', () => {
    const result = computePeaks({ channelData: [f32(0.5, 0.5), f32(0.25, 0.25)], sampleRate: 2 }, { peaks: 2, channels: 'separate' })
    assert.equal(result.channels, 'separate')
    assert.deepEqual(result.peaks, [[100, 100], [50, 50]])
})

await test('peaks: the result describes the audio', () => {
    const result = computePeaks({ channelData: [new Float32Array(10).fill(0.5), new Float32Array(10).fill(0.5)], sampleRate: 10 }, { peaks: 5 })
    assert.equal(result.duration, 1)
    assert.equal(result.sampleRate, 10)
    assert.equal(result.channelCount, 2)
})

await test('peaks: 200 peaks, the average method and mixed channels by default', () => {
    const result = computePeaks({ channelData: [new Float32Array(1000).fill(0.5)], sampleRate: 1000 })
    assert.equal(result.peaks.length, 200)
    assert.equal(result.channels, 'mix')
    assert.deepEqual(resolvePeaksOptions(undefined), { peaks: 200, method: 'average', channels: 'mix' })
})

await test('peaks: fewer samples than peaks is a NotEnoughSamplesError', () => {
    assert.throws(() => computePeaks({ channelData: [f32(0.1, 0.2, 0.3)], sampleRate: 3 }, { peaks: 5 }), (error: unknown) => {
        assert.ok(error instanceof NotEnoughSamplesError)
        assert.equal(error.samples, 3)
        assert.equal(error.peaks, 5)
        return true
    })
})

await test('peaks: no samples is a NoAudioError', () => {
    assert.throws(() => computePeaks({ channelData: [new Float32Array(0)], sampleRate: 44100 }), NoAudioError)
})

await test('peaks: invalid options are an InvalidOptionError naming the option', () => {
    const audio: DecodedAudio = { channelData: [new Float32Array(10)], sampleRate: 10 }
    const cases: [PeaksOptions, string][] = [
        [{ peaks: 0 }, 'peaks'],
        [{ peaks: -1 }, 'peaks'],
        [{ peaks: 1.5 }, 'peaks'],
        [{ peaks: Number.NaN }, 'peaks'],
        [{ method: 'max' as PeaksMethod }, 'method'],
        [{ channels: 'left' as 'mix' }, 'channels'],
        // values a message can not simply turn into text
        [{ method: Symbol('max') as unknown as PeaksMethod }, 'method'],
        [{ channels: Symbol('left') as unknown as 'mix' }, 'channels'],
        [{ peaks: Object.create(null) as number }, 'peaks'],
    ]
    for (const [options, option] of cases) {
        assert.throws(() => computePeaks(audio, options), (error: unknown) => {
            assert.ok(error instanceof InvalidOptionError)
            assert.equal(error.option, option)
            return true
        })
    }
})

function threeChannels(frames: number): Float32Array[] {
    return [0, 1, 2].map(channel => Float32Array.from({ length: frames }, (_, frame) => Math.sin((frame + 1) * (channel + 1) * 0.37)))
}

await test('peaks: audio added in chunks of any size gives the same result', () => {
    const channelData = threeChannels(97)
    for (const channels of ['mix', 'separate'] as const) {
        const expected = computePeaks({ channelData, sampleRate: 97 }, { peaks: 10, method: 'rms', channels })
        for (const chunkSize of [1, 3, 7]) {
            const accumulator = createPeaksAccumulator(resolvePeaksOptions({ peaks: 10, method: 'rms', channels }), argumentProblems)
            for (let start = 0; start < 97; start += chunkSize) {
                accumulator.add({ channelData: channelData.map(channel => channel.subarray(start, start + chunkSize)), sampleRate: 97 })
            }
            assert.deepEqual(accumulator.finish(), expected, `chunks of ${String(chunkSize)} frames, ${channels}`)
        }
    }
})

// decoded audio given to computePeaks is the caller's argument
function isAudioArgument(error: unknown): boolean {
    assert.ok(error instanceof InvalidArgumentError)
    assert.equal(error.argument, 'audio')
    assert.equal(error.fault, 'bug')
    return true
}

await test('peaks: decoded audio of the wrong shape is a problem of who gave it, for computePeaks an InvalidArgumentError', () => {
    const options = resolvePeaksOptions({ peaks: 2 })
    const sampleRate = createPeaksAccumulator(options, argumentProblems)
    sampleRate.add({ channelData: [f32(0.1, 0.2)], sampleRate: 2 })
    assert.throws(() => {
        sampleRate.add({ channelData: [f32(0.1, 0.2)], sampleRate: 3 })
    }, isAudioArgument)
    const channelCount = createPeaksAccumulator(options, argumentProblems)
    channelCount.add({ channelData: [f32(0.1, 0.2)], sampleRate: 2 })
    assert.throws(() => {
        channelCount.add({ channelData: [f32(0.1, 0.2), f32(0.1, 0.2)], sampleRate: 2 })
    }, isAudioArgument)
    const wrongShapes: unknown[] = [
        { channelData: [f32(0.1, 0.2), f32(0.1)], sampleRate: 2 },
        { channelData: [], sampleRate: 2 },
        { channelData: [f32(0.1)], sampleRate: 0 },
        // one channel instead of a list of channels
        { channelData: f32(0.1, 0.2), sampleRate: 2 },
        { channelData: [null], sampleRate: 2 },
        // an AudioBuffer of the Web Audio API, not decoded audio of this package
        { getChannelData: () => f32(0.1), numberOfChannels: 1, sampleRate: 2 },
        {},
        null,
    ]
    for (const audio of wrongShapes) {
        assert.throws(() => computePeaks(audio as DecodedAudio, { peaks: 1 }), isAudioArgument)
    }
})

await test('peaks: an unexpected error of computePeaks is an InternalError', () => {
    const cause = new TypeError('boom')
    const audio = {
        get channelData(): Float32Array[] {
            throw cause
        },
        sampleRate: 2,
    }
    assert.throws(() => computePeaks(audio, { peaks: 1 }), (error: unknown) => {
        assert.ok(error instanceof InternalError)
        assert.equal(error.fault, 'bug')
        assert.equal(error.cause, cause)
        return true
    })
})

// a plain implementation of the floor windows v1 and holoarcade use, to
// check the fine windows of the accumulator against
function floorWindowPeaks(samples: Float32Array, count: number, method: PeaksMethod): number[] {
    const windowSize = Math.floor(samples.length / count)
    const values: number[] = []
    for (let peak = 0; peak < count; peak++) {
        let sum = 0
        for (let index = peak * windowSize; index < (peak + 1) * windowSize; index++) {
            const sample = samples[index] ?? 0
            sum += method === 'average' ? Math.abs(sample) : sample * sample
        }
        values.push(method === 'average' ? sum / windowSize : Math.sqrt(sum / windowSize))
    }
    const max = Math.max(...values)
    return values.map(value => Math.round(value / max * 100))
}

await test('peaks: a long track gives the peaks of plain floor windows, within 1', () => {
    // a deterministic ramp with noise (a linear congruential generator)
    let seed = 42
    const samples = Float32Array.from({ length: 1_000_000 }, (_, index) => {
        seed = (seed * 1103515245 + 12345) % 2147483648
        return (index / 1_000_000) * ((seed / 2147483648) * 2 - 1)
    })
    for (const method of ['average', 'rms'] as const) {
        const actual = computePeaks({ channelData: [samples], sampleRate: 44100 }, { peaks: 200, method }).peaks
        const expected = floorWindowPeaks(samples, 200, method)
        actual.forEach((peak, index) => {
            assert.ok(Math.abs(peak - (expected[index] ?? 0)) <= 1, `${method} peak ${String(index)}: ${String(peak)} instead of ${String(expected[index])}`)
        })
    }
})

/** Collects the garbage: gc() is only there with --expose-gc, which a running process can still turn on. */
function collectGarbage(): void {
    setFlagsFromString('--expose-gc')
    ;(runInNewContext('gc') as () => void)()
}

await test('peaks: a long track does not need memory in proportion to its length', () => {
    // 15 minutes are enough to merge the fine windows several times
    const second = Float32Array.from({ length: 44100 }, (_, index) => Math.sin(index / 10))
    const chunk = { channelData: [second, second], sampleRate: 44100 }
    const accumulator = createPeaksAccumulator(resolvePeaksOptions(undefined), argumentProblems)
    // the garbage of the chunks would count without a collection first
    collectGarbage()
    const before = process.memoryUsage()
    for (let seconds = 0; seconds < 900; seconds++) {
        accumulator.add(chunk)
    }
    collectGarbage()
    const after = process.memoryUsage()
    const result = accumulator.finish()
    assert.equal(result.peaks.length, 200)
    assert.equal(result.duration, 900)
    const grown = (after.heapUsed + after.arrayBuffers) - (before.heapUsed + before.arrayBuffers)
    assert.ok(grown < 50 * 1024 * 1024, `the memory grew by ${String(Math.round(grown / 1024 / 1024))} MB`)
})

await test('peaks: more than a hundred thousand peaks', () => {
    const samples = Float32Array.from({ length: 130_000 }, (_, index) => (index % 100) / 100)
    const result = computePeaks({ channelData: [samples], sampleRate: 44100 }, { peaks: 130_000 })
    assert.equal(result.peaks.length, 130_000)
    assert.equal(Math.max(...result.peaks.slice(0, 100)), 100)
})

await test('peaks: samples that are not numbers are an InvalidArgumentError for computePeaks, not null peaks', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.throws(() => computePeaks({ channelData: [f32(0.1, bad, 0.3, 0.4)], sampleRate: 4 }, { peaks: 2 }), isAudioArgument)
    }
})
