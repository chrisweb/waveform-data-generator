import assert from 'node:assert/strict'
import childProcess, { execFileSync } from 'node:child_process'
import fsPromises, { copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { mock } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { builtinDecoder } from '../src/decoders/builtin.js'
import { ffmpegDecoder } from '../src/decoders/ffmpeg.js'
import { appendTail, formatExitCode } from '../src/decoders/ffmpeg-output.js'
import { DecodeFailedError, DecoderUnavailableError, InvalidOptionError, NoAudioError, NotEnoughSamplesError, ReadFailedError } from '../src/errors.js'
import { generatePeaks } from '../src/generate.js'
import { openInput } from '../src/input.js'
import type { DecoderPlugin } from '../src/types.js'
import {
    assertPeaksClose,
    chunksOf,
    createBitmap,
    createWav,
    demoTrackPath,
    mockFetch,
    readFixturePeaks,
    withTemporaryDirectory,
} from './helpers.js'

const decoder = ffmpegDecoder()
const demoBytes = new Uint8Array(await readFile(demoTrackPath))
const v1Peaks = await readFixturePeaks('demo-mono-44100.json')

async function temporaryEntries(): Promise<string[]> {
    return (await readdir(tmpdir())).filter(name => name.startsWith('waveform-data-generator-'))
}

await test('ffmpeg: the peaks of the demo song stay within 1 of version 1, from a path, bytes and a stream', async () => {
    for (const input of [demoTrackPath, demoBytes, chunksOf(demoBytes, 65536)]) {
        const result = await generatePeaks(input, { decoder })
        assertPeaksClose(result.peaks, v1Peaks)
        assert.equal(result.channelCount, 2)
        assert.equal(result.sampleRate, 44100)
    }
})

await test('ffmpeg: measures every channel of a 3-channel wav', async () => {
    const wav = createWav([[0.5, 0.5, 0.5, 0.5], [0.25, -0.25, 0.25, -0.25], [0, 0, 1, 1]], { format: 'float32' })
    const result = await generatePeaks(wav, { decoder, peaks: 2, channels: 'separate' })
    assert.deepEqual(result.peaks, [[50, 50], [25, 25], [0, 100]])
})

await test('ffmpeg: resamples to the sample rate given to the decoder', async () => {
    const wav = createWav([new Array<number>(1000).fill(10000)])
    await assert.rejects(generatePeaks(wav, { decoder: ffmpegDecoder({ sampleRate: 11025 }), peaks: 300 }), (error: unknown) => {
        assert.ok(error instanceof NotEnoughSamplesError)
        assert.ok(error.samples < 300, `${String(error.samples)} samples`)
        return true
    })
})

await test('ffmpeg: an invalid sample rate is an InvalidOptionError', () => {
    for (const sampleRate of [0, -1, 1.5]) {
        assert.throws(() => ffmpegDecoder({ sampleRate }), (error: unknown) => error instanceof InvalidOptionError && error.option === 'sampleRate')
    }
})

await test('ffmpeg: an empty ffmpegPath is an InvalidOptionError, not a bug of the decoder', () => {
    // like ffmpegPath: process.env.FFMPEG_PATH with an empty variable
    for (const ffmpegPath of ['', 'ff\u0000mpeg', 42, 10n, Object.create(null) as unknown]) {
        assert.throws(() => ffmpegDecoder({ ffmpegPath: ffmpegPath as string }), (error: unknown) => error instanceof InvalidOptionError && error.option === 'ffmpegPath')
    }
})

await test('ffmpeg: decodes an m4a with its index at the end, from a path, bytes and a URL, without leaving temporary files', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const before = await temporaryEntries()
        const fetchMock = mockFetch(() => new Response(m4a))
        try {
            for (const input of [m4aPath, m4a, new URL('https://example.com/sine.m4a')]) {
                const result = await generatePeaks(input, { decoder })
                assert.equal(result.peaks.length, 200)
                assert.ok(Math.abs(result.duration - 2) < 0.1, `duration ${String(result.duration)}`)
            }
        } finally {
            fetchMock.restore()
        }
        assert.deepEqual(await temporaryEntries(), before)
    })
})

await test('ffmpeg: input ffmpeg can not decode is a DecodeFailedError with the explanation of ffmpeg', async () => {
    await withTemporaryDirectory(async (directory) => {
        const textPath = join(directory, 'notes.txt')
        await writeFile(textPath, 'this is not audio\n')
        for (const input of [textPath, new TextEncoder().encode('this is not audio\n')]) {
            await assert.rejects(generatePeaks(input, { decoder }), (error: unknown) => {
                assert.ok(error instanceof DecodeFailedError)
                assert.equal(error.decoder, 'ffmpeg')
                assert.match(error.message, /^ffmpeg failed \(exit code -?\d+\): \S/)
                return true
            })
        }
    })
})

await test('ffmpeg: a missing ffmpeg is a DecoderUnavailableError', async () => {
    await withTemporaryDirectory(async (directory) => {
        const missing = ffmpegDecoder({ ffmpegPath: join(directory, 'no-ffmpeg-here') })
        for (const input of [demoTrackPath, demoBytes]) {
            await assert.rejects(generatePeaks(input, { decoder: missing }), (error: unknown) => {
                assert.ok(error instanceof DecoderUnavailableError)
                assert.equal(error.decoder, 'ffmpeg')
                assert.match(error.message, /builtin decoder/)
                return true
            })
        }
    })
})

await test('ffmpeg: aborting stops ffmpeg and removes the temporary file', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=60', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const before = await temporaryEntries()

        const children: childProcess.ChildProcess[] = []
        const originalSpawn = childProcess.spawn
        const spawnMock = mock.method(childProcess, 'spawn', (...parameters: Parameters<typeof childProcess.spawn>) => {
            const child = originalSpawn(...parameters)
            children.push(child)
            return child
        })
        syncBuiltinESMExports()
        try {
            for (const input of [demoTrackPath, demoBytes, m4a]) {
                const controller = new AbortController()
                const reason = new Error('stopped')
                // aborts as soon as the first decoded chunk arrives
                const aborting: DecoderPlugin = {
                    name: 'aborting',
                    canDecode: () => true,
                    decode: async function* (encoded, options) {
                        for await (const chunk of decoder.decode(encoded, options)) {
                            yield chunk
                            controller.abort(reason)
                        }
                    },
                }
                await assert.rejects(generatePeaks(input, { decoder: aborting, signal: controller.signal }), error => error === reason)
            }
        } finally {
            spawnMock.mock.restore()
            syncBuiltinESMExports()
        }
        assert.equal(children.length, 3)
        for (const child of children) {
            assert.ok(child.exitCode !== null || child.signalCode !== null, 'ffmpeg still runs')
        }
        assert.deepEqual(await temporaryEntries(), before)
    })
})

await test('ffmpeg: decodes paths with spaces, non-ascii characters, a leading dash or a colon', async () => {
    await withTemporaryDirectory(async (directory) => {
        const wavPath = join(directory, 'source.wav')
        await writeFile(wavPath, createWav([[3277, -3277, 6554, -6554, 9830, -9830, 13107, -13107, 16384, -16384]]))
        // a colon is not allowed in file names on windows
        const names = ['my sóng 1.wav', '-dash.wav', ...(process.platform === 'win32' ? [] : ['a:b.wav'])]
        for (const name of names) {
            const path = join(directory, name)
            await copyFile(wavPath, path)
            const result = await generatePeaks(path, { decoder, peaks: 5 })
            assert.deepEqual(result.peaks, [20, 40, 60, 80, 100], name)
        }
    })
})

async function* breaksOff(bytes: Uint8Array, after: number): AsyncGenerator<Uint8Array> {
    yield await Promise.resolve(bytes.slice(0, after))
    throw new Error('connection lost')
}

await test('ffmpeg: a download that breaks off fails, instead of giving the peaks of the part that arrived', async () => {
    await assert.rejects(generatePeaks(breaksOff(demoBytes, 1_000_000), { decoder }), (error: unknown) => {
        assert.ok(error instanceof ReadFailedError)
        assert.equal((error.cause as Error).message, 'connection lost')
        return true
    })
})

await test('ffmpeg: a failing input of the decoder used directly is a ReadFailedError', async () => {
    const chunks = decoder.decode({ bytes: breaksOff(demoBytes, 1_000_000) }, { format: 'mp3' })
    await assert.rejects(async () => {
        for await (const chunk of chunks) {
            assert.ok(chunk.sampleRate > 0)
        }
    }, (error: unknown) => {
        assert.ok(error instanceof ReadFailedError)
        assert.equal(error.message, 'reading the input failed')
        assert.equal((error.cause as Error).message, 'connection lost')
        return true
    })
})

await test('ffmpeg: an mp4 download that breaks off leaves no temporary file', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const before = await temporaryEntries()
        await assert.rejects(generatePeaks(breaksOff(m4a, 20_000), { decoder }), (error: unknown) => {
            assert.ok(error instanceof ReadFailedError)
            assert.equal((error.cause as Error).message, 'connection lost')
            return true
        })
        assert.deepEqual(await temporaryEntries(), before)
    })
})

await test('ffmpeg: aborting the decoder used directly rejects with an AbortError', async () => {
    const controller = new AbortController()
    const encoded = await openInput(demoTrackPath)
    const chunks = decoder.decode(encoded, { format: 'mp3', signal: controller.signal })
    try {
        await assert.rejects(async () => {
            for await (const chunk of chunks) {
                assert.ok(chunk.sampleRate > 0)
                controller.abort()
            }
        }, { name: 'AbortError' })
    } finally {
        // ffmpeg reads the path itself, generatePeaks would close the stream
        await encoded.bytes[Symbol.asyncIterator]().return?.()
    }
})

await test('ffmpeg: a program that is not ffmpeg is a DecoderUnavailableError', async () => {
    // node prints its version for -v and exits with 0, no wav
    const notFfmpeg = ffmpegDecoder({ ffmpegPath: process.execPath })
    await assert.rejects(generatePeaks(demoTrackPath, { decoder: notFfmpeg }), (error: unknown) => {
        assert.ok(error instanceof DecoderUnavailableError)
        assert.equal(error.fault, 'environment')
        assert.match(error.message, /output of ffmpeg/)
        return true
    })
})

await test('ffmpeg: decodes every format', () => {
    assert.equal(decoder.name, 'ffmpeg')
    assert.equal(decoder.canDecode('ogg'), true)
    assert.equal(decoder.canDecode(undefined), true)
})

await test('ffmpeg: a file without an audio stream is a NoAudioError', async () => {
    await withTemporaryDirectory(async (directory) => {
        const videoPath = join(directory, 'video.mkv')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=32x32:rate=5', '-c:v', 'ffv1', videoPath])
        for (const input of [videoPath, createBitmap()]) {
            await assert.rejects(generatePeaks(input, { decoder }), NoAudioError)
        }
    })
})

await test('ffmpeg: decodes rf64, which the builtin decoder declines', async () => {
    await withTemporaryDirectory(async (directory) => {
        const rf64Path = join(directory, 'big.wav')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-rf64', 'always', rf64Path])
        const result = await generatePeaks(rf64Path, { decoder: [builtinDecoder(), decoder], peaks: 10 })
        assert.ok(Math.abs(result.duration - 1) < 0.05, `duration ${String(result.duration)}`)
    })
})

await test('ffmpeg: error messages keep the end of a long error output', () => {
    assert.equal(appendTail('abc', 'def', 4), 'cdef')
    assert.equal(appendTail('ab', 'cd', 10), 'abcd')
    assert.equal(appendTail('', 'x'.repeat(70_000), 65536).length, 65536)
})

await test('ffmpeg: exit codes are shown as signed numbers, windows reports them unsigned', () => {
    assert.equal(formatExitCode(3199971767), '-1094995529')
    assert.equal(formatExitCode(1), '1')
})

await test('ffmpeg: the error message has the end of a long error output and a signed exit code', async () => {
    // instead of ffmpeg: a node.js process that writes 70000 characters to
    // stderr, and exits with the code windows reports for ffmpeg's -1094995529
    const originalSpawn = childProcess.spawn
    const spawnMock = mock.method(childProcess, 'spawn', (_command: string, _arguments: string[], options: childProcess.SpawnOptions) => {
        const child = originalSpawn(process.execPath, ['-e', 'process.stderr.write("x".repeat(70000) + "the end", () => process.exit(1))'], options)
        const emit = child.emit.bind(child)
        child.emit = (event: string | symbol, ...values: unknown[]): boolean => event === 'close' ? emit(event, 3199971767, null) : emit(event, ...values)
        return child
    })
    syncBuiltinESMExports()
    try {
        await assert.rejects(generatePeaks(demoTrackPath, { decoder }), (error: unknown) => {
            assert.ok(error instanceof DecodeFailedError)
            assert.ok(error.message.startsWith('ffmpeg failed (exit code -1094995529): x'), error.message.slice(0, 60))
            assert.ok(error.message.endsWith('the end'))
            assert.ok(error.message.length < 65536 + 60, String(error.message.length))
            return true
        })
    } finally {
        spawnMock.mock.restore()
        syncBuiltinESMExports()
    }
})

await test('ffmpeg: ffmpeg stopped by a signal is a DecoderUnavailableError', async () => {
    // a node.js process instead of ffmpeg, whose close reports the signal
    // that killed it (an out of memory killer, a kill by hand)
    const originalSpawn = childProcess.spawn
    const spawnMock = mock.method(childProcess, 'spawn', (_command: string, _arguments: string[], options: childProcess.SpawnOptions) => {
        const child = originalSpawn(process.execPath, ['-e', ''], options)
        const emit = child.emit.bind(child)
        child.emit = (event: string | symbol, ...values: unknown[]): boolean => event === 'close' ? emit(event, null, 'SIGKILL') : emit(event, ...values)
        return child
    })
    syncBuiltinESMExports()
    try {
        await assert.rejects(generatePeaks(demoTrackPath, { decoder }), (error: unknown) => {
            assert.ok(error instanceof DecoderUnavailableError)
            assert.equal(error.decoder, 'ffmpeg')
            assert.equal(error.fault, 'environment')
            assert.match(error.message, /SIGKILL/)
            return true
        })
    } finally {
        spawnMock.mock.restore()
        syncBuiltinESMExports()
    }
})

await test('ffmpeg: a temporary file that can not be written is a DecoderUnavailableError', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const cause = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
        const mkdtempMock = mock.method(fsPromises, 'mkdtemp', () => Promise.reject(cause))
        syncBuiltinESMExports()
        try {
            await assert.rejects(generatePeaks(m4a, { decoder }), (error: unknown) => {
                assert.ok(error instanceof DecoderUnavailableError)
                assert.equal(error.fault, 'environment')
                assert.equal(error.cause, cause)
                return true
            })
        } finally {
            mkdtempMock.mock.restore()
            syncBuiltinESMExports()
        }
    })
})

await test('ffmpeg: aborting the decoder used directly while it writes the temporary file is an AbortError, the file gets removed', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const before = await temporaryEntries()
        const controller = new AbortController()
        // sends slowly, the abort comes while the temporary file gets written
        async function* slowly(): AsyncGenerator<Uint8Array> {
            for (let offset = 0; offset < m4a.length; offset += 1000) {
                yield m4a.slice(offset, offset + 1000)
                controller.abort()
                await setTimeout(20)
            }
        }
        const chunks = decoder.decode({ bytes: slowly() }, { format: 'mp4', signal: controller.signal })
        await assert.rejects(async () => {
            for await (const chunk of chunks) {
                assert.ok(chunk.sampleRate > 0)
            }
        }, { name: 'AbortError' })
        assert.deepEqual(await temporaryEntries(), before)
    })
})

await test('ffmpeg: a temporary directory that can not be removed neither loses the peaks nor hides the error', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const before = await temporaryEntries()
        // windows: a virus scanner holds the file, rm fails after its retries
        const originalRm = fsPromises.rm
        const rmMock = mock.method(fsPromises, 'rm', () => Promise.reject(Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' })))
        syncBuiltinESMExports()
        try {
            const result = await generatePeaks(m4a, { decoder, peaks: 10 })
            assert.equal(result.peaks.length, 10)
            await assert.rejects(generatePeaks(breaksOff(m4a, 2000), { decoder }), ReadFailedError)
        } finally {
            rmMock.mock.restore()
            syncBuiltinESMExports()
            for (const entry of (await temporaryEntries()).filter(name => !before.includes(name))) {
                await originalRm(join(tmpdir(), entry), { recursive: true, force: true })
            }
        }
    })
})

await test('ffmpeg: an mp4 of the decoder used directly whose stream fails is a ReadFailedError', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const before = await temporaryEntries()
        const chunks = decoder.decode({ bytes: breaksOff(m4a, 2000) }, { format: 'mp4' })
        await assert.rejects(async () => {
            for await (const chunk of chunks) {
                assert.ok(chunk.sampleRate > 0)
            }
        }, (error: unknown) => {
            assert.ok(error instanceof ReadFailedError, String(error))
            assert.equal((error.cause as Error).message, 'connection lost')
            return true
        })
        assert.deepEqual(await temporaryEntries(), before)
    })
})

await test('ffmpeg: aborting the decoder used directly while a stream that stopped sending fills the temporary file does not wait forever', async () => {
    await withTemporaryDirectory(async (directory) => {
        const m4aPath = join(directory, 'sine.m4a')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', m4aPath])
        const m4a = new Uint8Array(await readFile(m4aPath))
        const before = await temporaryEntries()
        const controller = new AbortController()
        // sends the first bytes, then nothing
        async function* stalls(): AsyncGenerator<Uint8Array> {
            yield await Promise.resolve(m4a.slice(0, 1000))
            controller.abort()
            await new Promise(() => undefined)
        }
        const chunks = decoder.decode({ bytes: stalls() }, { format: 'mp4', signal: controller.signal })
        const decoding = (async () => {
            for await (const chunk of chunks) {
                assert.ok(chunk.sampleRate > 0)
            }
        })()
        // without the fix this waits forever: give up after 5 seconds
        const outcome = await Promise.race([decoding.then(() => 'decoded', (error: unknown) => (error as Error).name), setTimeout(5000, 'still waiting after 5 seconds')])
        assert.equal(outcome, 'AbortError')
        assert.deepEqual(await temporaryEntries(), before)
    })
})
