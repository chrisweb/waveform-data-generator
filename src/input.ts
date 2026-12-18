import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DownloadFailedError, InvalidArgumentError, InvalidInputError, ReadFailedError } from './errors.js'
import type { AudioInput, EncodedAudio } from './types.js'

// bytes in memory get passed on in slices (no copies), so that decoders
// process them chunk by chunk like any other stream
const sliceSize = 64 * 1024

async function* slices(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
    for (let offset = 0; offset < bytes.length; offset += sliceSize) {
        yield await Promise.resolve(bytes.subarray(offset, offset + sliceSize))
    }
}

function isAsyncIterable(input: unknown): input is AsyncIterable<Uint8Array> {
    return typeof input === 'object' && input !== null && Symbol.asyncIterator in input
}

/** The path of a file: URL; an encoded slash, or a host on POSIX, name no file path. */
function filePathOf(url: URL): string {
    try {
        return fileURLToPath(url)
    } catch (error) {
        throw new InvalidInputError(`the URL ${url.href} names no file path`, { cause: error })
    }
}

function cannotBeRead(path: string, error: unknown): ReadFailedError {
    return new ReadFailedError(`the file ${path} can not be read (${String((error as NodeJS.ErrnoException).code)})`, { cause: error })
}

async function openFile(filePath: string, signal: AbortSignal | undefined): Promise<EncodedAudio> {
    const path = resolve(filePath)
    let isFile: boolean
    try {
        isFile = (await stat(path)).isFile()
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        // the path can not name a file: too long, a loop of links, a NUL character
        if (code === 'ENAMETOOLONG' || code === 'ELOOP' || code === 'ERR_INVALID_ARG_VALUE') {
            throw new InvalidInputError(`${path} is no valid file path (${code})`, { cause: error })
        }
        // ENOTDIR: a part of the path is a file
        if (code !== 'ENOENT' && code !== 'ENOTDIR') {
            throw cannotBeRead(path, error)
        }
        const hint = /^https?:\/\//.test(filePath) ? ', to download a URL pass a URL object: new URL(\'' + filePath + '\')' : ''
        throw new InvalidInputError(`the file ${path} does not exist${hint}`, { cause: error })
    }
    if (!isFile) {
        throw new InvalidInputError(`${path} is not a file`)
    }
    // stat works on a file without read permission, opening it does not:
    // opened and closed here, the error says why. The stream opens it again,
    // a FileHandle that nobody closes would crash the process when collected
    try {
        await (await open(path)).close()
    } catch (error) {
        throw cannotBeRead(path, error)
    }
    const stream = signal === undefined ? createReadStream(path) : createReadStream(path, { signal })
    return { bytes: stream, path }
}

async function download(url: URL, signal: AbortSignal | undefined): Promise<EncodedAudio> {
    let response: Response
    try {
        response = await fetch(url, signal === undefined ? {} : { signal })
    } catch (error) {
        // no response at all, the cause tells why (the network, an abort, ...)
        throw new DownloadFailedError(url.href, undefined, { cause: error })
    }
    if (!response.ok) {
        // the body is an error page, not the audio
        await response.body?.cancel()
        throw new DownloadFailedError(url.href, response.status)
    }
    if (response.body === null) {
        return { bytes: slices(new Uint8Array(0)) }
    }
    return { bytes: response.body }
}

/**
 * Turns any AudioInput into a stream of bytes; for file paths and file: URLs
 * it also returns the path, which a decoder like ffmpeg can read directly.
 */
export async function openInput(input: AudioInput, signal?: AbortSignal): Promise<EncodedAudio> {
    signal?.throwIfAborted()
    if (typeof input === 'string') {
        return openFile(input, signal)
    }
    if (input instanceof URL) {
        if (input.protocol === 'file:') {
            return openFile(filePathOf(input), signal)
        }
        if (input.protocol === 'http:' || input.protocol === 'https:') {
            return download(input, signal)
        }
        throw new InvalidInputError(`the protocol ${input.protocol} is not supported, use a file path, a file: URL or an http(s): URL`)
    }
    if (input instanceof Uint8Array) {
        return { bytes: slices(input) }
    }
    if (input instanceof ArrayBuffer) {
        return { bytes: slices(new Uint8Array(input)) }
    }
    if (input instanceof Blob) {
        return { bytes: input.stream() }
    }
    if (isAsyncIterable(input)) {
        return { bytes: input }
    }
    throw new InvalidArgumentError('input', 'the input has to be a file path, a URL, bytes, a Blob or a stream of bytes')
}

/**
 * Reads the first bytes of a stream without losing them: the returned stream
 * still yields every byte, the peeked ones included.
 */
export async function peek(bytes: AsyncIterable<Uint8Array>, length: number): Promise<{ head: Uint8Array, bytes: AsyncIterable<Uint8Array> }> {
    const iterator = bytes[Symbol.asyncIterator]()
    const buffered: Uint8Array[] = []
    let size = 0
    let done = false
    while (size < length) {
        const result = await iterator.next()
        if (result.done === true) {
            done = true
            break
        }
        buffered.push(result.value)
        size += result.value.length
    }

    const head = new Uint8Array(Math.min(size, length))
    let offset = 0
    for (const chunk of buffered) {
        // reading stopped at the chunk that completed the head, only that
        // last chunk can have more bytes than the head still needs
        const part = chunk.subarray(0, head.length - offset)
        head.set(part, offset)
        offset += part.length
    }

    async function* rest(): AsyncGenerator<Uint8Array> {
        try {
            yield* buffered
            if (done) {
                return
            }
            for (let result = await iterator.next(); result.done !== true; result = await iterator.next()) {
                yield result.value
            }
        } finally {
            // also when the consumer stops early: release the source
            await iterator.return?.()
        }
    }

    return { head, bytes: rest() }
}
