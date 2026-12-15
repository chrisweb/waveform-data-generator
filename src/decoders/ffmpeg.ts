import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { DecodeFailedError, DecoderUnavailableError, InvalidOptionError, NoAudioError, WaveformError } from '../errors.js'
import type { DecodedChunk, DecoderPlugin, DecodeOptions, EncodedAudio } from '../types.js'
import { appendTail, formatExitCode, stderrLimit } from './ffmpeg-output.js'
import { readFloatWavStream } from './wav-stream.js'

export interface FfmpegDecoderOptions {
    /** The ffmpeg binary, `ffmpeg` (found through the PATH) by default. */
    ffmpegPath?: string
    /** Resamples the audio first, a lower sample rate decodes long files faster. */
    sampleRate?: number
}

function ffmpegArguments(input: string, sampleRate: number | undefined): string[] {
    return [
        ...['-v', 'error'],
        ...['-i', input],
        '-vn',
        ...['-map_metadata', '-1'],
        ...['-fflags', '+bitexact'],
        ...(sampleRate === undefined ? [] : ['-ar', String(sampleRate)]),
        // a 32-bit float wav: its header tells the channels and the sample rate
        ...['-f', 'wav'],
        ...['-acodec', 'pcm_f32le'],
        'pipe:1',
    ]
}

/** MP4 files often have their index at the end, ffmpeg has to seek to read them, which a pipe does not allow. */
async function writeTemporaryFile(bytes: AsyncIterable<Uint8Array>, signal: AbortSignal | undefined): Promise<{ directory: string, path: string }> {
    const directory = await mkdtemp(join(tmpdir(), 'waveform-data-generator-'))
    const path = join(directory, 'input.mp4')
    try {
        await pipeline(Readable.from(bytes), createWriteStream(path), signal === undefined ? {} : { signal })
    } catch (error) {
        await rm(directory, { recursive: true, force: true, maxRetries: 5 })
        throw error
    }
    return { directory, path }
}

async function stop(ffmpeg: ChildProcessWithoutNullStreams): Promise<void> {
    if (ffmpeg.exitCode === null && ffmpeg.signalCode === null) {
        const closed = once(ffmpeg, 'close')
        ffmpeg.kill()
        await closed.catch(() => undefined)
    }
}

async function* decodeWithFfmpeg(ffmpegPath: string, sampleRate: number | undefined, input: EncodedAudio, options: DecodeOptions): AsyncGenerator<DecodedChunk> {
    const { signal } = options
    let temporary: { directory: string, path: string } | undefined
    let ffmpeg: ChildProcessWithoutNullStreams | undefined
    try {
        let path = input.path
        if (path === undefined && options.format === 'mp4') {
            temporary = await writeTemporaryFile(input.bytes, signal)
            path = temporary.path
        }
        // the file: protocol, so that ffmpeg reads names with a colon or a
        // leading dash as file names
        const source = path === undefined ? 'pipe:0' : `file:${resolve(path)}`
        const child = spawn(ffmpegPath, ffmpegArguments(source, sampleRate), signal === undefined ? {} : { signal })
        ffmpeg = child

        let stderr = ''
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (data: string) => {
            stderr = appendTail(stderr, data, stderrLimit)
        })
        const exit = new Promise<number | null>((resolveExit, rejectExit) => {
            child.once('error', rejectExit)
            child.once('close', resolveExit)
        })
        // awaited by settle, unless decoding stops early
        exit.catch(() => undefined)

        // an error of the input (a broken download) has to win over the exit
        // code: ffmpeg would decode the part it got and succeed
        let inputError: unknown
        if (path === undefined) {
            const bytes = input.bytes
            const reading = async function* (): AsyncGenerator<Uint8Array> {
                try {
                    yield* bytes
                } catch (error) {
                    // the pipeline closes stdin, ffmpeg stops at the end of what it got
                    inputError = error
                    throw error
                }
            }
            // ffmpeg can stop reading early (invalid data): that write error
            // (EPIPE) does not matter, the exit code tells what happened
            pipeline(Readable.from(reading()), child.stdin).catch(() => undefined)
        } else {
            // ffmpeg reads the file itself
            child.stdin.end()
        }

        const settle = async (): Promise<void> => {
            let code: number | null
            try {
                code = await exit
            } catch (error) {
                // the signal aborted and killed ffmpeg, or it could not start
                if (signal?.aborted === true) {
                    throw error
                }
                throw new DecoderUnavailableError('ffmpeg', `ffmpeg could not be started (${String((error as NodeJS.ErrnoException).code)}): install it, set ffmpegPath, or use the builtin decoder`, { cause: error })
            }
            if (inputError instanceof WaveformError) {
                throw inputError
            }
            if (inputError !== undefined) {
                throw new DecodeFailedError('ffmpeg', 'reading the input failed', { cause: inputError })
            }
            // no audio stream to decode (an image, a video without sound)
            if (code !== 0 && /does not contain any stream|matches no streams/.test(stderr)) {
                throw new NoAudioError(`the input has no audio stream: ${stderr.trim()}`)
            }
            if (code !== 0) {
                throw new DecodeFailedError('ffmpeg', `ffmpeg failed (exit code ${formatExitCode(code)}): ${stderr.trim()}`)
            }
        }

        try {
            yield* readFloatWavStream(child.stdout)
        } catch (error) {
            // when ffmpeg failed, its output is no wav: its own error is the
            // better explanation
            await settle()
            throw error
        }
        await settle()
    } finally {
        // decoding stopped early: stop ffmpeg before the temporary file goes
        if (ffmpeg !== undefined) {
            await stop(ffmpeg)
        }
        if (temporary !== undefined) {
            await rm(temporary.directory, { recursive: true, force: true, maxRetries: 5 })
        }
    }
}

/**
 * Decodes any format ffmpeg reads, streaming: the audio never has to be in
 * memory as a whole. Needs the ffmpeg binary.
 */
export function ffmpegDecoder(options: FfmpegDecoderOptions = {}): DecoderPlugin {
    const { sampleRate } = options
    if (sampleRate !== undefined && (!Number.isSafeInteger(sampleRate) || sampleRate < 1)) {
        throw new InvalidOptionError('sampleRate', `sampleRate has to be a positive integer, got ${String(sampleRate)}`)
    }
    const ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    return {
        name: 'ffmpeg',
        canDecode: () => true,
        decode: (input, decodeOptions) => decodeWithFfmpeg(ffmpegPath, sampleRate, input, decodeOptions),
    }
}

