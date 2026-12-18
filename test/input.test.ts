import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fsPromises, { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { mock } from 'node:test'
import { pathToFileURL } from 'node:url'
import { DownloadFailedError, InvalidArgumentError, InvalidInputError, ReadFailedError } from '../src/errors.js'
import { openInput, peek } from '../src/input.js'
import type { AudioInput } from '../src/types.js'
import { chunksOf, collect, createWav, mockFetch } from './helpers.js'

const content = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

const directory = await mkdtemp(join(tmpdir(), 'waveform-test-'))
process.once('exit', () => {
    void rm(directory, { recursive: true, force: true })
})
const filePath = join(directory, 'track.wav')
await writeFile(filePath, content)


await test('input: a file path gets read, and the path is kept', async () => {
    const input = await openInput(filePath)
    assert.equal(input.path, filePath)
    assert.deepEqual(await collect(input.bytes), content)
})

await test('input: a file URL is a path', async () => {
    const input = await openInput(pathToFileURL(filePath))
    assert.equal(input.path, filePath)
    assert.deepEqual(await collect(input.bytes), content)
})

await test('input: an http URL gets downloaded with fetch', async () => {
    const fetchMock = mockFetch(() => new Response(content))
    try {
        const input = await openInput(new URL('https://example.com/track.wav'))
        assert.equal(input.path, undefined)
        assert.deepEqual(await collect(input.bytes), content)
        assert.deepEqual(fetchMock.requests, ['https://example.com/track.wav'])
    } finally {
        fetchMock.restore()
    }
})

await test('input: bytes, buffers, blobs and streams get read as they are, without a path', async () => {
    const inputs: AudioInput[] = [
        content,
        content.slice().buffer,
        new Blob([content]),
        new Blob([content]).stream(),
        chunksOf(content, 3),
    ]
    for (const audioInput of inputs) {
        const input = await openInput(audioInput)
        assert.equal(input.path, undefined)
        assert.deepEqual(await collect(input.bytes), content)
    }
})

await test('input: a missing file is an InvalidInputError, the input\'s fault', async () => {
    await assert.rejects(openInput(join(directory, 'missing.wav')), (error: unknown) => {
        assert.ok(error instanceof InvalidInputError)
        assert.equal(error.fault, 'input')
        return true
    })
})

await test('input: a directory is an InvalidInputError', async () => {
    await assert.rejects(openInput(directory), InvalidInputError)
})

await test('input: a string that looks like a URL is a path, the error says to pass a URL object', async () => {
    await assert.rejects(openInput('https://example.com/track.wav'), (error: unknown) => {
        assert.ok(error instanceof InvalidInputError)
        assert.match(error.message, /URL object/)
        return true
    })
})

await test('input: an error status of the server is a DownloadFailedError', async () => {
    const fetchMock = mockFetch(() => new Response('not found', { status: 404 }))
    try {
        await assert.rejects(openInput(new URL('https://example.com/missing.wav')), (error: unknown) => {
            assert.ok(error instanceof DownloadFailedError)
            assert.equal(error.status, 404)
            assert.equal(error.url, 'https://example.com/missing.wav')
            return true
        })
    } finally {
        fetchMock.restore()
    }
})

await test('input: a response without a body is an empty input', async () => {
    const fetchMock = mockFetch(() => new Response(null, { status: 200 }))
    try {
        const input = await openInput(new URL('https://example.com/empty.wav'))
        assert.equal((await collect(input.bytes)).length, 0)
    } finally {
        fetchMock.restore()
    }
})

await test('input: other URL protocols are an InvalidInputError', async () => {
    await assert.rejects(openInput(new URL('ftp://example.com/track.wav')), InvalidInputError)
})

await test('input: anything else is an InvalidArgumentError, a bug of the calling code', async () => {
    for (const input of [42, {}]) {
        await assert.rejects(openInput(input as unknown as AudioInput), (error: unknown) => {
            assert.ok(error instanceof InvalidArgumentError)
            assert.equal(error.argument, 'input')
            assert.equal(error.fault, 'bug')
            return true
        })
    }
})

await test('input: an aborted signal rejects with its reason and downloads nothing', async () => {
    const fetchMock = mockFetch(() => new Response(content))
    try {
        const controller = new AbortController()
        const reason = new Error('stopped')
        controller.abort(reason)
        await assert.rejects(openInput(new URL('https://example.com/track.wav'), controller.signal), reason)
        await assert.rejects(openInput(filePath, controller.signal), reason)
        assert.equal(fetchMock.requests.length, 0)
    } finally {
        fetchMock.restore()
    }
})

await test('input: aborting while a file is being read stops reading it', async () => {
    const controller = new AbortController()
    const input = await openInput(filePath, controller.signal)
    controller.abort()
    await assert.rejects(collect(input.bytes), { name: 'AbortError' })
})

await test('input: the signal reaches the download', async () => {
    const fetchMock = mockFetch(() => new Response(content))
    try {
        const controller = new AbortController()
        const input = await openInput(new URL('https://example.com/track.wav'), controller.signal)
        assert.deepEqual(await collect(input.bytes), content)
        assert.equal(fetchMock.signals[0], controller.signal)
    } finally {
        fetchMock.restore()
    }
})

await test('input: peek returns the first bytes and a stream that still has every byte', async () => {
    const { head, bytes } = await peek(chunksOf(content, 1), 12)
    assert.deepEqual(head, content.slice(0, 12))
    assert.deepEqual(await collect(bytes), content)
})

await test('input: peek on a short input returns what there is', async () => {
    const { head, bytes } = await peek(chunksOf(content.slice(0, 5), 2), 12)
    assert.deepEqual(head, content.slice(0, 5))
    assert.deepEqual(await collect(bytes), content.slice(0, 5))
})

await test('input: peek on an empty input returns no bytes', async () => {
    const { head, bytes } = await peek(chunksOf(new Uint8Array(0), 1), 12)
    assert.equal(head.length, 0)
    assert.equal((await collect(bytes)).length, 0)
})

await test('input: bytes are passed on in chunks of at most 64 KiB, without copying', async () => {
    const bytes = new Uint8Array(200_000)
    for (const audioInput of [bytes, bytes.buffer]) {
        const sizes: number[] = []
        for await (const chunk of (await openInput(audioInput)).bytes) {
            sizes.push(chunk.length)
            assert.equal(chunk.buffer, bytes.buffer)
        }
        assert.deepEqual(sizes, [65536, 65536, 65536, 3392])
    }
})

await test('input: a failed download (the network) is a DownloadFailedError without status', async () => {
    const fetchMock = mockFetch(() => {
        throw new TypeError('fetch failed')
    })
    try {
        await assert.rejects(openInput(new URL('https://example.com/song.mp3')), (error: unknown) => {
            assert.ok(error instanceof DownloadFailedError)
            assert.equal(error.status, undefined)
            assert.equal((error.cause as Error).message, 'fetch failed')
            assert.equal(error.message, 'the download of https://example.com/song.mp3 failed')
            return true
        })
    } finally {
        fetchMock.restore()
    }
})

await test('input: a path that can not name a file is an InvalidInputError, not the environment', async () => {
    for (const code of ['ENAMETOOLONG', 'ELOOP']) {
        const statMock = mock.method(fsPromises, 'stat', () => Promise.reject(Object.assign(new Error(code), { code })))
        syncBuiltinESMExports()
        try {
            await assert.rejects(openInput(filePath), (error: unknown) => {
                assert.ok(error instanceof InvalidInputError, code)
                assert.equal(error.fault, 'input')
                assert.match(error.message, new RegExp(code))
                return true
            })
        } finally {
            statMock.mock.restore()
            syncBuiltinESMExports()
        }
    }
    // a NUL character can not be in a path
    await assert.rejects(openInput(join(directory, 'a\u0000b.wav')), InvalidInputError)
})

await test('input: a file: URL that names no file path is an InvalidInputError', async () => {
    // an encoded slash can not be a part of a file name
    await assert.rejects(openInput(new URL('file:///C:/a%2Fb.mp3')), (error: unknown) => {
        assert.ok(error instanceof InvalidInputError)
        assert.equal(error.fault, 'input')
        return true
    })
})

await test('input: a file that can not be read is a ReadFailedError that says why, not that it does not exist', async () => {
    const statMock = mock.method(fsPromises, 'stat', () => Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })))
    syncBuiltinESMExports()
    try {
        await assert.rejects(openInput(filePath), (error: unknown) => {
            assert.ok(error instanceof ReadFailedError)
            assert.equal(error.fault, 'environment')
            assert.match(error.message, /can not be read \(EACCES\)/)
            assert.doesNotMatch(error.message, /does not exist/)
            return true
        })
    } finally {
        statMock.mock.restore()
        syncBuiltinESMExports()
    }
})

await test('input: a file without read permission says why', { skip: process.platform !== 'win32' && process.getuid?.() === 0 ? 'root reads every file' : false }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'waveform-test-'))
    const path = join(directory, 'locked.wav')
    await writeFile(path, createWav([[1000, 2000]]))
    try {
        // stat works on such a file, opening it does not
        if (process.platform === 'win32') {
            execFileSync('icacls', [path, '/deny', '*S-1-1-0:(RD)'])
        } else {
            await chmod(path, 0)
        }
        await assert.rejects(openInput(path), (error: unknown) => {
            assert.ok(error instanceof ReadFailedError)
            assert.equal(error.fault, 'environment')
            assert.match(error.message, /can not be read \((EACCES|EPERM)\)/)
            return true
        })
    } finally {
        if (process.platform === 'win32') {
            execFileSync('icacls', [path, '/remove:d', '*S-1-1-0'])
        }
        await rm(directory, { recursive: true, force: true })
    }
})

await test('input: a path below a file does not exist', async () => {
    await assert.rejects(openInput(join(filePath, 'below')), (error: unknown) => {
        assert.ok(error instanceof InvalidInputError)
        assert.match(error.message, /does not exist/)
        return true
    })
})
