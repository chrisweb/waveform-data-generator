import assert from 'node:assert/strict'
import childProcess, { execFile, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import test, { mock } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ignoreBrokenPipe, runCli } from '../src/cli/run.js'
import { assertPeaksClose, chunksOf, createWav, demoTrackPath, mockFetch, readFixturePeaks, withTemporaryDirectory } from './helpers.js'

const rootDirectory = fileURLToPath(new URL('../../', import.meta.url))
const demoBytes = new Uint8Array(await readFile(demoTrackPath))
const v1Peaks = await readFixturePeaks('demo-mono-44100.json')

interface CliResult {
    code: number
    stdout: string
    stderr: string
}

async function cli(argv: string[], stdin: AsyncIterable<Uint8Array> = chunksOf(new Uint8Array(0), 1)): Promise<CliResult> {
    let stdout = ''
    let stderr = ''
    const io = {
        stdout: { write: (text: string) => (stdout += text) },
        stderr: { write: (text: string) => (stderr += text) },
        stdin,
    }
    const code = await runCli(argv, io, '2.0.0-test')
    return { code, stdout, stderr }
}

await test('cli: prints the peaks of a file as json', async () => {
    const { code, stdout, stderr } = await cli([demoTrackPath])
    assert.equal(stderr, '')
    assert.equal(code, 0)
    const output = JSON.parse(stdout) as { peaks: number[], duration: number, sampleRate: number, channelCount: number }
    assertPeaksClose(output.peaks, v1Peaks)
    assert.ok(Math.abs(output.duration - 272.95) < 0.05, `duration ${String(output.duration)}`)
    assert.equal(output.sampleRate, 44100)
    assert.equal(output.channelCount, 2)
    assert.ok(stdout.endsWith('}\n'))
})

await test('cli: prints the peaks as comma separated text', async () => {
    const { code, stdout } = await cli([demoTrackPath, '--format', 'text'])
    assert.equal(code, 0)
    assert.match(stdout, /^\d+(,\d+){199}\n$/)
})

await test('cli: prints one line per channel with separate channels', async () => {
    await withTemporaryDirectory(async (directory) => {
        const wavPath = join(directory, 'stereo.wav')
        await writeFile(wavPath, createWav([[16384, 16384], [8192, 8192]]))
        const { code, stdout } = await cli([wavPath, '--channels', 'separate', '--format', 'text', '--peaks', '2', '--method', 'rms'])
        assert.equal(code, 0)
        assert.equal(stdout, '100,100\n50,50\n')
    })
})

await test('cli: prints the help and the version', async () => {
    const help = await cli(['--help'])
    assert.equal(help.code, 0)
    assert.match(help.stdout, /--peaks/)
    assert.match(help.stdout, /--decoder/)
    assert.match(help.stdout, /Exit codes: 0 success, 1 the input .*\s2 invalid usage, 3 the environment .*\s4 a bug/s)
    const version = await cli(['--version'])
    assert.equal(version.code, 0)
    assert.equal(version.stdout, '2.0.0-test\n')
})

await test('cli: invalid usage exits with 2 and explains it', async () => {
    const cases = [
        [],
        [demoTrackPath, demoTrackPath],
        [demoTrackPath, '--peaks', '0'],
        [demoTrackPath, '--peaks', 'many'],
        [demoTrackPath, '--method', 'max'],
        [demoTrackPath, '--unknown'],
        [demoTrackPath, '--format', 'xml'],
        [demoTrackPath, '--decoder', 'other'],
        [demoTrackPath, '--decoder', 'builtin', '--sample-rate', '8000'],
        [demoTrackPath, '--sample-rate', '0'],
        [demoTrackPath, '--plugin', './test/fixtures/missing-plugin'],
        [demoTrackPath, '--plugin', './test/fixtures/not-a-plugin'],
    ]
    for (const argv of cases) {
        const { code, stdout, stderr } = await cli(argv)
        assert.equal(code, 2, argv.join(' '))
        assert.equal(stdout, '')
        assert.match(stderr, /usage: waveform-data-generator/, argv.join(' '))
    }
})

await test('cli: errors exit with 1 and their code', async () => {
    const { code, stdout, stderr } = await cli([join(rootDirectory, 'missing.mp3')])
    assert.equal(code, 1)
    assert.equal(stdout, '')
    assert.match(stderr, /^ERR_INVALID_INPUT: /)
})

await test('cli: the builtin decoder recognizes the format by the content, not the extension', async () => {
    const { code, stdout } = await cli([demoTrackPath, '--decoder', 'builtin'])
    assert.equal(code, 0)
    assertPeaksClose((JSON.parse(stdout) as { peaks: number[] }).peaks, v1Peaks)
})

await test('cli: the builtin decoder does not decode flac, auto falls back to ffmpeg', async () => {
    await withTemporaryDirectory(async (directory) => {
        const flacPath = join(directory, 'sine.flac')
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'flac', flacPath])
        const builtin = await cli([flacPath, '--decoder', 'builtin'])
        assert.equal(builtin.code, 1)
        assert.match(builtin.stderr, /^ERR_UNSUPPORTED_FORMAT: /)
        const auto = await cli([flacPath, '--decoder', 'auto', '--peaks', '10'])
        assert.equal(auto.code, 0)
        assert.equal((JSON.parse(auto.stdout) as { peaks: number[] }).peaks.length, 10)
    })
})

await test('cli: reads the audio from stdin with -', async () => {
    const { code, stdout } = await cli(['-', '--peaks', '10'], chunksOf(demoBytes, 65536))
    assert.equal(code, 0)
    assert.equal((JSON.parse(stdout) as { peaks: number[] }).peaks.length, 10)
})

await test('cli: downloads a URL', async () => {
    const fetchMock = mockFetch(() => new Response(demoBytes))
    try {
        const { code, stdout } = await cli(['https://example.com/song.mp3', '--peaks', '10', '--decoder', 'builtin'])
        assert.equal(code, 0)
        assert.equal((JSON.parse(stdout) as { peaks: number[] }).peaks.length, 10)
        assert.deepEqual(fetchMock.requests, ['https://example.com/song.mp3'])
    } finally {
        fetchMock.restore()
    }
})

await test('cli: uses the decoder of a plugin, before the other decoders', async () => {
    const { code, stdout } = await cli([demoTrackPath, '--plugin', './test/fixtures/plugin', '--peaks', '5'])
    assert.equal(code, 0)
    assert.deepEqual((JSON.parse(stdout) as { peaks: number[] }).peaks, [20, 40, 60, 80, 100])
})

await test('cli: a plugin that fails while it gets created is a bug, exit code 4', async () => {
    const { code, stderr } = await cli([demoTrackPath, '--plugin', './test/fixtures/broken-plugin'])
    assert.equal(code, 4)
    assert.match(stderr, /the broken plugin failed/)
})

await test('cli: exit codes follow the fault', async () => {
    // the input: 1
    const missing = await cli([join(rootDirectory, 'missing.mp3')])
    assert.equal(missing.code, 1)
    assert.match(missing.stderr, /^ERR_INVALID_INPUT: /)
    // invalid usage: 2
    const invalidOption = await cli([demoTrackPath, '--peaks', '0'])
    assert.equal(invalidOption.code, 2)
    assert.match(invalidOption.stderr, /usage: waveform-data-generator/)
    // a bug: 4, an error of a plugin that is none of the package
    const bug = await cli([demoTrackPath, '--plugin', './test/fixtures/throwing-plugin'])
    assert.equal(bug.code, 4)
    assert.match(bug.stderr, /^ERR_DECODER_BUG: .*a bug in the plugin/)
    // the environment: 3, ffmpeg is missing
    const originalSpawn = childProcess.spawn
    const spawnMock = mock.method(childProcess, 'spawn', (_command: string, parameters: string[], options: childProcess.SpawnOptions) => originalSpawn('this-program-does-not-exist', parameters, options))
    syncBuiltinESMExports()
    try {
        const noFfmpeg = await cli([demoTrackPath])
        assert.equal(noFfmpeg.code, 3)
        assert.match(noFfmpeg.stderr, /^ERR_DECODER_UNAVAILABLE: /)
    } finally {
        spawnMock.mock.restore()
        syncBuiltinESMExports()
    }
})

await test('cli: an error of a plugin with its own copy of the package keeps its fault', async () => {
    const { code, stderr } = await cli([demoTrackPath, '--plugin', './test/fixtures/copy-error-plugin'])
    assert.equal(code, 1)
    assert.equal(stderr, 'ERR_DECODE_FAILED: damaged\n')
})

await test('cli: an error with a fault this version does not know is a bug, exit code 4', async () => {
    const { code, stderr } = await cli([demoTrackPath, '--plugin', './test/fixtures/future-fault-plugin'])
    assert.equal(code, 4)
    assert.equal(stderr, 'ERR_DECODE_FAILED: a fault of the future\n')
})

await test('cli: an unexpected error is a bug, exit code 4', async () => {
    let stderr = ''
    const io = {
        stdout: {
            write: (): never => {
                throw new TypeError('stdout is closed')
            },
        },
        stderr: { write: (text: string) => (stderr += text) },
        stdin: chunksOf(new Uint8Array(0), 1),
    }
    const code = await runCli([demoTrackPath, '--peaks', '5'], io, '2.0.0-test')
    assert.equal(code, 4)
    assert.match(stderr, /stdout is closed/)
})

await test('cli: the 7 parameters of version 1 still work, with a deprecation warning', async () => {
    const { code, stdout, stderr } = await cli([dirname(demoTrackPath), '868276', 'ogg', '200', 'local', 'json', 'false'])
    assert.equal(code, 0)
    assertPeaksClose((JSON.parse(stdout) as { peaks: number[] }).peaks, v1Peaks)
    assert.match(stderr, /the 7 positional parameters of v1 are deprecated/)
})

await test('cli: the text output and the sample rate of version 1', async () => {
    await withTemporaryDirectory(async (directory) => {
        await writeFile(join(directory, 'constant.wav'), createWav([new Array<number>(1000).fill(10000)]))
        const text = await cli([directory, 'constant', 'wav', '10', 'local', 'text', 'true'])
        assert.equal(text.code, 0)
        assert.equal(text.stdout, '100,100,100,100,100,100,100,100,100,100\n')
        // at 11025 Hz only about 250 of the 1000 samples are left
        const resampled = await cli([directory, 'constant', 'wav', '300', 'local', 'json', 'sr=11025'])
        assert.equal(resampled.code, 1)
        assert.match(resampled.stderr, /ERR_NOT_ENOUGH_SAMPLES: /)
    })
})

await test('cli: the providers of version 1 are gone', async () => {
    const { code, stderr } = await cli(['./downloads', '868276', 'ogg', '200', 'jamendo', 'json', 'false'])
    assert.equal(code, 2)
    assert.match(stderr, /providers were removed in v2/)
})

await test('cli: the bin prints the version of the package', async () => {
    const { version } = JSON.parse(await readFile(join(rootDirectory, 'package.json'), 'utf8')) as { version: string }
    const { stdout } = await promisify(execFile)(process.execPath, [join(rootDirectory, '.test-build/src/cli/main.js'), '--version'])
    assert.equal(stdout, `${version}\n`)
})

await test('cli: an invalid URL is an invalid usage', async () => {
    const { code, stderr } = await cli(['http://'])
    assert.equal(code, 2)
    assert.match(stderr, /usage: waveform-data-generator/)
})

await test('cli: auto uses ffmpeg for every format when the sample rate is set, only ffmpeg can resample', async () => {
    await withTemporaryDirectory(async (directory) => {
        const wavPath = join(directory, 'constant.wav')
        await writeFile(wavPath, createWav([new Array<number>(1000).fill(10000)]))
        // at 11025 Hz only about 250 of the 1000 samples are left
        const { code, stderr } = await cli([wavPath, '--decoder', 'auto', '--sample-rate', '11025', '--peaks', '300'])
        assert.equal(code, 1)
        assert.match(stderr, /^ERR_NOT_ENOUGH_SAMPLES: /)
    })
})

// a plugin package in node_modules, with the given package.json fields
async function installPlugin(directory: string, name: string, fields: Record<string, unknown>, entry: string): Promise<void> {
    await writePlugin(join(directory, 'node_modules', name), name, fields, entry)
}

// a plugin package in a directory: package.json and the plugin as entry
async function writePlugin(packageDirectory: string, name: string, fields: Record<string, unknown>, entry: string): Promise<void> {
    await mkdir(join(packageDirectory, dirname(entry)), { recursive: true })
    await writeFile(join(packageDirectory, 'package.json'), JSON.stringify({ name, type: 'module', ...fields }))
    await writeFile(join(packageDirectory, entry), `export default {
    name: '${name}',
    canDecode: () => true,
    decode: async function* () {
        yield { channelData: [Float32Array.from([0.1, 0.2, 0.3, 0.4, 0.5])], sampleRate: 5 }
    },
}
`)
}

await test('cli: loads plugin packages from the node_modules of the current directory, like import does', async () => {
    await withTemporaryDirectory(async (directory) => {
        await installPlugin(directory, 'esm-only-plugin', { exports: { '.': { node: { import: './dist/index.js' } } } }, 'dist/index.js')
        await installPlugin(directory, 'default-plugin', { exports: { default: './plugin.js' } }, 'plugin.js')
        await installPlugin(directory, 'string-plugin', { exports: './lib/plugin.js' }, 'lib/plugin.js')
        await installPlugin(directory, 'main-plugin', { main: './main.js' }, 'main.js')
        await installPlugin(directory, 'index-plugin', {}, 'index.js')
        await installPlugin(directory, 'array-plugin', { exports: [{ require: './plugin.cjs' }, './fallback.js'] }, 'fallback.js')
        await installPlugin(directory, '@scope/scoped-plugin', { exports: { '.': { import: './scoped.js' } } }, 'scoped.js')
        // subpaths of a package: exported, with a pattern, or a file of a package without exports
        const subpaths = { '.': './main.js', './decoder': { import: './lib/decoder.js' }, './decoders/*': './lib/decoders/*.js', './decoders/internal/*': null }
        await installPlugin(directory, 'subpath-plugin', { exports: subpaths }, 'lib/decoder.js')
        await installPlugin(directory, 'subpath-plugin', { exports: subpaths }, 'lib/decoders/fake.js')
        await installPlugin(directory, 'plain-plugin', {}, 'lib/plugin.js')
        // without exports, main like in commonjs: without extension, or a directory
        await installPlugin(directory, 'legacy-main-plugin', { main: 'lib/plugin' }, 'lib/plugin.js')
        await installPlugin(directory, 'main-directory-plugin', { main: 'lib' }, 'lib/index.js')
        // the order of the conditions in the package decides, like in node.js; only the right file exists
        await installPlugin(directory, 'condition-order-plugin', { exports: { node: './node.js', import: './import.js' } }, 'node.js')
        // of two patterns with the same prefix the longer one wins
        await installPlugin(directory, 'pattern-length-plugin', { exports: { './d/*': './a/*', './d/*.js': './b/*.js' } }, 'b/x.js')
        // a null condition is not exported, the default after it does not count
        await installPlugin(directory, 'null-condition-plugin', { exports: { import: null, default: './x.js' } }, 'x.js')
        // * matches at least one character
        await installPlugin(directory, 'empty-match-plugin', { exports: { './p/*': './lib/*.js' } }, 'lib/.js')
        // exported, but the file is missing
        await installPlugin(directory, 'missing-file-plugin', { exports: './missing.js' }, 'other.js')
        // installed, but nothing for import: like import, no fallback to index.js
        await installPlugin(directory, 'require-only-plugin', { exports: { require: './plugin.cjs' } }, 'index.js')
        await installPlugin(directory, 'require-array-plugin', { exports: [{ require: './plugin.cjs' }] }, 'index.js')
        const nested = join(directory, 'project', 'src')
        await mkdir(nested, { recursive: true })
        const originalDirectory = process.cwd()
        // a project directory below the node_modules, like a monorepo package
        process.chdir(nested)
        try {
            for (const name of ['esm-only-plugin', 'default-plugin', 'string-plugin', 'main-plugin', 'index-plugin', 'array-plugin', '@scope/scoped-plugin', 'subpath-plugin/decoder', 'subpath-plugin/decoders/fake', 'plain-plugin/lib/plugin.js', 'legacy-main-plugin', 'main-directory-plugin', 'condition-order-plugin', 'pattern-length-plugin/d/x.js']) {
                const { code, stdout, stderr } = await cli([demoTrackPath, '--plugin', name, '--peaks', '5'])
                assert.equal(code, 0, `${name}: ${stderr}`)
                assert.deepEqual((JSON.parse(stdout) as { peaks: number[] }).peaks, [20, 40, 60, 80, 100], name)
            }
            const missing = await cli([demoTrackPath, '--plugin', 'not-installed-plugin'])
            assert.equal(missing.code, 2)
            assert.match(missing.stderr, /not-installed-plugin/)
            // one message, not a message wrapped in another
            assert.doesNotMatch(missing.stderr, /Error: the plugin/)
            const missingFile = await cli([demoTrackPath, '--plugin', 'missing-file-plugin'])
            assert.equal(missingFile.code, 2)
            assert.match(missingFile.stderr, /the plugin missing-file-plugin could not be loaded: .*missing\.js/)
            for (const [name, subpath] of [['require-only-plugin', '.'], ['require-array-plugin', '.'], ['subpath-plugin/missing', './missing'], ['null-condition-plugin', '.'], ['empty-match-plugin/p/', './p/'], ['subpath-plugin/decoders/internal/x', './decoders/internal/x'], ['string-plugin/other', './other']]) {
                const notExported = await cli([demoTrackPath, '--plugin', String(name)])
                assert.equal(notExported.code, 2, String(name))
                assert.ok(notExported.stderr.includes(`exports nothing for import at ${String(subpath)}`), notExported.stderr)
            }
        } finally {
            process.chdir(originalDirectory)
        }
    })
})

await test('cli: loads plugins from paths like require.resolve, and a package from inside itself', async () => {
    await withTemporaryDirectory(async (directory) => {
        // a directory with the entry in main, and a file given without extension
        await writePlugin(join(directory, 'local-package'), 'local-package', { main: 'dist/index.js' }, 'dist/index.js')
        await writePlugin(join(directory, 'local'), 'local', {}, 'plugin.js')
        // a package refers to itself by its name, when it has exports (only import: require.resolve can not)
        await writePlugin(join(directory, 'self'), 'self-plugin', { exports: { import: './self.js' } }, 'self.js')
        const originalDirectory = process.cwd()
        process.chdir(directory)
        try {
            for (const [name, cwd] of [['./local-package', directory], ['./local/plugin', directory], ['self-plugin', join(directory, 'self')]]) {
                process.chdir(String(cwd))
                const { code, stdout, stderr } = await cli([demoTrackPath, '--plugin', String(name), '--peaks', '5'])
                assert.equal(code, 0, `${String(name)}: ${stderr}`)
                assert.deepEqual((JSON.parse(stdout) as { peaks: number[] }).peaks, [20, 40, 60, 80, 100], String(name))
            }
        } finally {
            process.chdir(originalDirectory)
        }
    })
})

await test('cli: the help in the README is the help of the command line', async () => {
    const help = await cli(['--help'])
    const readme = await readFile(join(rootDirectory, 'README.md'), 'utf8')
    // the block of the README that starts with the usage line
    const block = /```text\n(usage: waveform-data-generator[\s\S]*?)```/.exec(readme)?.[1]
    assert.equal(block, help.stdout)
})

await test('cli: output that nobody reads anymore is no error, like a pipe into head', async () => {
    const child = childProcess.spawn(process.execPath, [join(rootDirectory, '.test-build/src/cli/main.js'), demoTrackPath, '--peaks', '5'], { stdio: ['ignore', 'pipe', 'pipe'] })
    // the reader stops before the peaks come: writing them is a broken pipe (EPIPE)
    child.stdout.destroy()
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (data: string) => {
        stderr += data
    })
    const [code] = await once(child, 'close') as [number | null]
    assert.equal(stderr, '')
    assert.equal(code, 0)
})

await test('cli: only a broken pipe of stdout is no error', () => {
    assert.doesNotThrow(() => {
        ignoreBrokenPipe(Object.assign(new Error('broken pipe'), { code: 'EPIPE' }))
    })
    assert.throws(() => {
        ignoreBrokenPipe(Object.assign(new Error('bad file descriptor'), { code: 'EBADF' }))
    }, /bad file descriptor/)
})

await test('cli: a package.json that can not be read while looking for a plugin is an invalid usage', async () => {
    await withTemporaryDirectory(async (directory) => {
        // the package.json of the project the command line runs in, and the one of a plugin package
        const project = join(directory, 'project')
        await mkdir(project, { recursive: true })
        await installPlugin(directory, 'broken-json-plugin', {}, 'index.js')
        await writeFile(join(directory, 'node_modules', 'broken-json-plugin', 'package.json'), '{ "name": "broken-json-plugin", ')
        const originalDirectory = process.cwd()
        process.chdir(project)
        try {
            for (const [content, name] of [['{ not json', 'some-plugin'], ['null', 'some-plugin'], ['{}', 'broken-json-plugin']]) {
                await writeFile(join(project, 'package.json'), String(content))
                const { code, stderr } = await cli([demoTrackPath, '--plugin', String(name)])
                assert.equal(code, 2, `${String(content)}: ${stderr}`)
                assert.match(stderr, /package\.json/)
                assert.match(stderr, /usage: waveform-data-generator/)
            }
        } finally {
            process.chdir(originalDirectory)
        }
    })
})
