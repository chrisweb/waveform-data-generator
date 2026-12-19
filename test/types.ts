// this file never runs: the type check (npm run typecheck) verifies that the
// published types allow every documented use and reject the wrong ones
import {
    computePeaks,
    DecodeFailedError,
    generatePeaks,
    WaveformError,
    type ChannelMode,
    type DecoderPlugin,
    type ErrorCode,
    type ErrorFault,
    type PeaksResult,
} from 'waveform-data-generator'
import { builtinDecoder } from 'waveform-data-generator/builtin'
import { ffmpegDecoder } from 'waveform-data-generator/ffmpeg'

function expectType<T>(value: T): T {
    return value
}

/** A decoder plugin someone else could write. */
export const ownPlugin: DecoderPlugin = {
    name: 'own',
    canDecode: format => format === 'wav',
    decode: async function* (input, options) {
        for await (const bytes of input.bytes) {
            options.signal?.throwIfAborted()
            yield { channelData: [new Float32Array(bytes.length)], sampleRate: 44100 }
        }
    },
}

export async function usage(mode: ChannelMode): Promise<void> {
    const decoder = builtinDecoder()

    const mixed = await generatePeaks('song.mp3', { decoder })
    expectType<number[]>(mixed.peaks)
    expectType<'mix'>(mixed.channels)

    const separate = await generatePeaks(new URL('https://example.com/song.mp3'), { decoder: [decoder, ffmpegDecoder()], channels: 'separate' })
    expectType<number[][]>(separate.peaks)

    // with a channel mode that is not known in advance, the result is either
    const either = await generatePeaks(new Uint8Array(0), { decoder, channels: mode, peaks: 100, method: 'rms' })
    expectType<PeaksResult>(either)
    // @ts-expect-error the peaks can be one list per channel
    expectType<number[]>(either.peaks)

    // @ts-expect-error the decoder is required
    await generatePeaks('song.mp3', {})
    // @ts-expect-error there is no method max
    await generatePeaks('song.mp3', { decoder, method: 'max' })
    // @ts-expect-error a number is no input
    await generatePeaks(42, { decoder })

    const computed = computePeaks({ channelData: [new Float32Array(10)], sampleRate: 10 }, { peaks: 5 })
    expectType<number[]>(computed.peaks)
    expectType<number[][]>(computePeaks({ channelData: [new Float32Array(10)], sampleRate: 10 }, { channels: 'separate' }).peaks)

    ffmpegDecoder({ ffmpegPath: '/usr/bin/ffmpeg', sampleRate: 22050 })
    // @ts-expect-error unknown option of the ffmpeg decoder
    ffmpegDecoder({ path: '/usr/bin/ffmpeg' })

    try {
        await generatePeaks('song.mp3', { decoder: ownPlugin, signal: AbortSignal.timeout(1000) })
    } catch (error) {
        if (error instanceof WaveformError) {
            expectType<ErrorCode>(error.code)
            expectType<ErrorFault>(error.fault)
        }
        // instanceof of a subclass narrows to the subclass
        if (error instanceof DecodeFailedError) {
            expectType<string>(error.decoder)
        }
        // @ts-expect-error a fault is input, environment or bug
        expectType<ErrorFault>('user')
    }
}
