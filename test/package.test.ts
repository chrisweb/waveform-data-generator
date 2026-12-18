import assert from 'node:assert/strict'
import { exec, execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const rootDirectory = fileURLToPath(new URL('../../', import.meta.url))

await test('package: contains only the build, its sources, the readme, the license and package.json', async () => {
    // a dry run lists the files without creating the package, the scripts
    // are skipped because npm test has just built dist
    const { stdout } = await promisify(exec)('npm pack --dry-run --json --ignore-scripts', { cwd: rootDirectory })
    // npm 12 returns an object with the package name as key, older versions
    // an array, Object.values works with both
    const pack = Object.values(JSON.parse(stdout) as Record<string, { files: { path: string }[] }>)[0]
    const files = (pack?.files ?? []).map(file => file.path)
    for (const file of ['dist/index.js', 'dist/index.d.ts', 'dist/decoders/ffmpeg.js', 'dist/decoders/builtin.js', 'dist/cli/main.js', 'src/index.ts', 'README.md', 'LICENSE', 'package.json']) {
        assert.ok(files.includes(file), `${file} is missing`)
    }
    const unexpected = files.filter(file => !/^(dist\/.+\.(js|d\.ts|js\.map|d\.ts\.map)|src\/.+\.ts|README\.md|LICENSE|package\.json)$/.test(file))
    assert.deepEqual(unexpected, [])
    // every source a source map points to is in the package, so that "go to definition" finds it
    for (const map of files.filter(file => file.endsWith('.map'))) {
        const { sources } = JSON.parse(await readFile(join(rootDirectory, map), 'utf8')) as { sources: string[] }
        for (const source of sources) {
            const packed = posix.join(posix.dirname(map), source)
            assert.ok(files.includes(packed), `${map} points to ${packed}, which is not in the package`)
        }
    }
})

// the build creates dist anew, git keeps the mode of the bin (CI checks dist on linux)
await test('package: the bin of the build is executable', { skip: process.platform === 'win32' ? 'windows has no executable bit' : false }, async () => {
    const { mode } = await stat(join(rootDirectory, 'dist/cli/main.js'))
    assert.equal(mode & 0o111, 0o111)
})

await test('package: exports the library, the ffmpeg decoder and the builtin decoder', async () => {
    assert.deepEqual(Object.keys(await import('waveform-data-generator')).sort(), [
        'DecodeFailedError',
        'DecoderBugError',
        'DecoderUnavailableError',
        'DownloadFailedError',
        'InternalError',
        'InvalidArgumentError',
        'InvalidInputError',
        'InvalidOptionError',
        'NoAudioError',
        'NotEnoughSamplesError',
        'ReadFailedError',
        'UnsupportedFormatError',
        'WaveformError',
        'computePeaks',
        'generatePeaks',
    ])
    assert.deepEqual(Object.keys(await import('waveform-data-generator/ffmpeg')), ['ffmpegDecoder'])
    assert.deepEqual(Object.keys(await import('waveform-data-generator/builtin')), ['builtinDecoder'])
})

await test('package: the bin of the build prints the version', async () => {
    const { version } = JSON.parse(await readFile(join(rootDirectory, 'package.json'), 'utf8')) as { version: string }
    const { stdout } = await promisify(execFile)(process.execPath, [join(rootDirectory, 'dist/cli/main.js'), '--version'])
    assert.equal(stdout, `${version}\n`)
})
