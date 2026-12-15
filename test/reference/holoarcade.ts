// The waveform algorithm of holoarcade (lib/audio/extract-waveform-samples.ts,
// mixToMono and buildNormalizedPeaks), copied as the reference the library's
// rms method has to match, so that holoarcade can switch to this package
// without its stored waveforms visibly changing. Only the sample count became
// a parameter. Do not "improve" it: it is the oracle, not the implementation.

function mixToMono(channelData: readonly Float32Array[]): Float32Array {
    if (channelData.length === 0) {
        return new Float32Array(0)
    }
    if (channelData.length === 1) {
        return channelData[0] as Float32Array
    }
    const length = (channelData[0] as Float32Array).length
    const mono = new Float32Array(length)
    for (let i = 0; i < length; i++) {
        let sum = 0
        for (const channel of channelData) {
            sum += channel[i] as number
        }
        mono[i] = sum / channelData.length
    }
    return mono
}

function buildNormalizedPeaks(mono: Float32Array, sampleCount: number): number[] {
    if (mono.length === 0) {
        return []
    }

    const windowSize = Math.max(1, Math.floor(mono.length / sampleCount))
    const rms: number[] = []

    for (let i = 0; i < sampleCount; i++) {
        const start = i * windowSize
        const end = Math.min(start + windowSize, mono.length)
        let sumOfSquares = 0
        for (let j = start; j < end; j++) {
            sumOfSquares += (mono[j] as number) * (mono[j] as number)
        }
        rms.push(Math.sqrt(sumOfSquares / (end - start)))
    }

    const maxRms = Math.max(...rms)
    if (maxRms === 0) {
        return new Array<number>(sampleCount).fill(0)
    }

    return rms.map(v => Math.round((v / maxRms) * 100))
}

export function holoarcadePeaks(channelData: readonly Float32Array[], count: number): number[] {
    return buildNormalizedPeaks(mixToMono(channelData), count)
}
