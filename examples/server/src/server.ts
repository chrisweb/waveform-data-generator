import { stat, readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { marked } from 'marked'
import { generatePeaks, InvalidInputError, ReadFailedError, WaveformError, type AudioInput, type ChannelMode, type DecoderPlugin, type ErrorFault, type PeaksMethod, type PeaksOptions } from 'waveform-data-generator'
import { builtinDecoder } from 'waveform-data-generator/builtin'
import { ffmpegDecoder } from 'waveform-data-generator/ffmpeg'

export interface PeaksServerOptions {
    /** The directory GET /peaks?file= reads from. */
    audioDirectory: string
    /** The decoders, by default WAV and MP3 in-process and every other format with ffmpeg. */
    decoders?: DecoderPlugin[]
    /** The largest upload in bytes, by default 100 MiB. */
    maxUploadBytes?: number
}

const defaultMaxUploadBytes = 100 * 1024 * 1024

/** An upload larger than the limit, a 413. */
class UploadTooLargeError extends Error {}

// a plain file name: no path, and not a hidden file
const fileNamePattern = /^\w[\w .-]*$/

function send(response: ServerResponse, status: number, contentType: string, body: string): void {
    response.writeHead(status, { 'Content-Type': contentType })
    response.end(body)
}

function sendError(response: ServerResponse, status: number, code: string, fault: ErrorFault, message: string): void {
    send(response, status, 'application/json', JSON.stringify({ error: { code, fault, message } }))
}

// the status of an error by its fault: the user's request, the server's
// environment (try again later), or a bug
const statusOfFault = { input: 422, environment: 503, bug: 500 } as const satisfies Record<ErrorFault, number>

/** The status of an error: by its fault, a few codes have a more precise one. */
function statusOf(error: WaveformError): number {
    switch (error.code) {
        case 'ERR_INVALID_OPTION':
        case 'ERR_INVALID_INPUT':
            return 400
        case 'ERR_UNSUPPORTED_FORMAT':
            return 415
        default:
            // a fault this version does not know (an error of a later copy of the package)
            return (statusOfFault as Partial<Record<string, number>>)[error.fault] ?? 500
    }
}

/** The options of the query, generatePeaks checks their values. */
function peaksOptions(url: URL): PeaksOptions {
    const peaks = url.searchParams.get('peaks')
    const method = url.searchParams.get('method')
    const channels = url.searchParams.get('channels')
    return {
        ...(peaks === null ? {} : { peaks: Number(peaks) }),
        ...(method === null ? {} : { method: method as PeaksMethod }),
        ...(channels === null ? {} : { channels: channels as ChannelMode }),
    }
}

async function isFile(path: string): Promise<boolean> {
    try {
        return (await stat(path)).isFile()
    } catch (error) {
        // not there is a 404, anything else (no permission for the audio
        // directory) a problem of the environment, a 503
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT' || code === 'ENOTDIR') {
            return false
        }
        throw new ReadFailedError(`the audio directory can not be read (${String(code)})`, { cause: error })
    }
}

/** The body of the request, which fails once it is larger than the limit. */
async function* limitedBody(request: IncomingMessage, limit: number): AsyncGenerator<Uint8Array> {
    let size = 0
    for await (const chunk of request as AsyncIterable<Uint8Array>) {
        size += chunk.length
        if (size > limit) {
            throw new UploadTooLargeError(`the upload is larger than ${String(limit)} bytes`)
        }
        yield chunk
    }
}

async function handle(request: IncomingMessage, response: ServerResponse, options: PeaksServerOptions, signal: AbortSignal): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (request.method === 'GET' && url.pathname === '/') {
        const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
        send(response, 200, 'text/html; charset=utf-8', await marked.parse(readme))
        return
    }
    if (url.pathname !== '/peaks' || (request.method !== 'GET' && request.method !== 'POST')) {
        sendError(response, 404, 'ERR_NOT_FOUND', 'input', 'there is nothing here, see the endpoints on the home page')
        return
    }
    let input: AudioInput
    if (request.method === 'GET') {
        const name = url.searchParams.get('file') ?? ''
        if (!fileNamePattern.test(name)) {
            throw new InvalidInputError('file has to be the name of a file of the audio directory, without a path')
        }
        const path = join(options.audioDirectory, name)
        if (!(await isFile(path))) {
            sendError(response, 404, 'ERR_NOT_FOUND', 'input', `there is no file ${name} in the audio directory`)
            return
        }
        input = path
    } else {
        const limit = options.maxUploadBytes ?? defaultMaxUploadBytes
        if (Number(request.headers['content-length'] ?? 0) > limit) {
            throw new UploadTooLargeError(`the upload is larger than ${String(limit)} bytes`)
        }
        // the body of the request, also without a content length never more than the limit
        input = limitedBody(request, limit)
    }
    const decoders = options.decoders ?? [builtinDecoder(), ffmpegDecoder()]
    const result = await generatePeaks(input, { ...peaksOptions(url), decoder: decoders, signal })
    send(response, 200, 'application/json', JSON.stringify(result))
}

/** An HTTP server that returns the peaks of audio files. */
export function createPeaksServer(options: PeaksServerOptions): Server {
    return createServer((request, response) => {
        // a client that disconnects stops the decoding
        const controller = new AbortController()
        response.once('close', () => {
            if (!response.writableEnded) {
                controller.abort()
            }
        })
        handle(request, response, options, controller.signal).catch((error: unknown) => {
            if (controller.signal.aborted) {
                // nobody waits for an answer
                return
            }
            // the library wraps the errors of reading the input, the limit of the upload is one
            const cause = error instanceof WaveformError && error.code === 'ERR_READ_FAILED' ? error.cause : error
            if (cause instanceof UploadTooLargeError) {
                // the rest of the upload is not read: the client learns it from the closed connection
                response.setHeader('Connection', 'close')
                sendError(response, 413, 'ERR_UPLOAD_TOO_LARGE', 'input', cause.message)
            } else if (error instanceof WaveformError) {
                // also the errors of a plugin with its own copy of the package
                sendError(response, statusOf(error), error.code, error.fault, error.message)
            } else {
                sendError(response, 500, 'ERR_INTERNAL', 'bug', String(error))
            }
        })
    })
}
