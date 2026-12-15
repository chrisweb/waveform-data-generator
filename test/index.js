import assert from 'node:assert/strict'
import { exec, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, rmSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { Readable } from 'node:stream'
import test, { mock } from 'node:test'
import AudioDataAnalyzer from '../server/library/audioDataAnalyzer.js'
import FileDownloader from '../server/library/fileDownloader.js'
import { getLocalWaveData, getRemoteWaveData, getWaveData } from '../server/library/waveformData.js'
import {
    assertPeaksMatch,
    createBitmap,
    createTemporaryDirectory,
    createWav,
    demoTrackPath,
    httpGet,
    readFixturePeaks,
    rootDirectory,
    runCli,
} from './helpers.js'

// the fixtures are the peaks of the demo song, as the generator created them
// before the tests existed, they make sure the results don't change
const monoPeaks = await readFixturePeaks('demo-mono-44100.json')
const stereoPeaks = await readFixturePeaks('demo-stereo.json')

// every test works on copies in a temporary directory, so that no test
// can modify the demo song or write into the downloads directory
const trackDirectory = await createTemporaryDirectory()

// remove the directory when the process ends, also when a test failed or
// crashed; the after() hook of node:test can not be used, with top-level
// awaited tests it already runs after the first test
process.once('exit', function () {
    rmSync(trackDirectory, { recursive: true, force: true, maxRetries: 5 })
})

await fs.copyFile(demoTrackPath, path.join(trackDirectory, '868276.ogg'))

// 1000 samples of the same loudness, at 44100 Hz
await fs.writeFile(path.join(trackDirectory, 'constant.wav'), createWav(new Array(1000).fill(1000)))
// pairs of samples that get louder, negative samples count as loud as positive ones
await fs.writeFile(path.join(trackDirectory, 'steps.wav'), createWav([100, -100, 200, -200, 300, -300, 400, -400, 500, -500]))
await fs.writeFile(path.join(trackDirectory, 'five.wav'), createWav([100, 200, 300, 400, 500]))
await fs.writeFile(path.join(trackDirectory, 'three.wav'), createWav([100, 200, 300]))
await fs.writeFile(path.join(trackDirectory, 'silent.wav'), createWav(new Array(10).fill(0)))
await fs.writeFile(path.join(trackDirectory, 'empty.wav'), createWav([]))
await fs.writeFile(path.join(trackDirectory, 'corrupt.ogg'), 'this is not audio\n')
await fs.writeFile(path.join(trackDirectory, 'picture.bmp'), createBitmap())

const timeout = { timeout: 60000 }

function getLocalPeaks(queryObject) {
    return new Promise(function (resolve) {
        getLocalWaveData({ serverDirectory: trackDirectory, ...queryObject }, function (error, peaks) {
            resolve({ error, peaks })
        })
    })
}

function getPeaks(queryObject) {
    return new Promise(function (resolve) {
        getWaveData(queryObject, function (error, peaks) {
            resolve({ error, peaks })
        })
    })
}

function getRemotePeaks(queryObject) {
    return new Promise(function (resolve) {
        getRemoteWaveData(queryObject, function (error, peaks) {
            resolve({ error, peaks })
        })
    })
}

const demoTrack = await fs.readFile(demoTrackPath)

// replaces the jamendo server: https.request answers with the given status
// and body, or fails with requestError, or breaks off the body with
// responseError; the tests never download anything from the internet
function fakeJamendo({ statusCode = 200, body = demoTrack, requestError, responseError } = {}) {

    const requests = []

    const requestMock = mock.method(https, 'request', function (options, onResponse) {

        requests.push(options)

        const fakeRequest = new EventEmitter()

        fakeRequest.end = function () {
            setImmediate(function () {

                if (requestError) {
                    fakeRequest.emit('error', requestError)
                    return
                }

                const response = new Readable({ read() {} })
                response.statusCode = statusCode
                response.statusMessage = statusCode === 200 ? 'OK' : 'Not Found'
                response.headers = { 'content-length': String(body.length) }

                onResponse(response)

                // the body arrives in two parts
                const half = Math.floor(body.length / 2)
                response.push(body.subarray(0, half))

                if (responseError) {
                    response.destroy(responseError)
                } else {
                    response.push(body.subarray(half))
                    response.push(null)
                }

            })
        }

        return fakeRequest

    })

    // the library imports request as a named export, this updates it
    syncBuiltinESMExports()

    return {
        requests,
        restore: function () {
            requestMock.mock.restore()
            syncBuiltinESMExports()
        }
    }

}

async function withFakeJamendo(options, callback) {
    const jamendo = fakeJamendo(options)
    try {
        return await callback(jamendo.requests)
    } finally {
        jamendo.restore()
    }
}

async function withoutPath(callback) {
    const originalPath = process.env.PATH
    // a directory that does not exist, an empty PATH can make linux fall
    // back to its default directories, where ffmpeg is installed
    process.env.PATH = path.join(trackDirectory, 'no-programs-here')
    try {
        return await callback()
    } finally {
        process.env.PATH = originalPath
    }
}

// cli

await test('cli: prints the peaks of a local track as json', timeout, async function () {
    const { code, stdout, stderr } = await runCli([trackDirectory, '868276', 'ogg', '200', 'local', 'json', 'false'])
    assert.equal(stderr, '')
    assert.equal(code, 0)
    assertPeaksMatch(JSON.parse(stdout).peaks, monoPeaks)
})

await test('cli: prints the peaks as comma separated text when the output format is not json', timeout, async function () {
    const { code, stdout, stderr } = await runCli([trackDirectory, '868276', 'ogg', '200', 'local', 'text', 'false'])
    assert.equal(stderr, '')
    assert.equal(code, 0)
    assert.match(stdout, /^\d+(,\d+){199}\n$/)
    assertPeaksMatch(stdout.trim().split(',').map(Number), monoPeaks)
})

await test('cli: uses the channels and sample rate of the track when format detection is true', timeout, async function () {
    const { code, stdout } = await runCli([trackDirectory, '868276', 'ogg', '200', 'local', 'json', 'true'])
    assert.equal(code, 0)
    assertPeaksMatch(JSON.parse(stdout).peaks, stereoPeaks)
})

await test('cli: resamples the track to the sample rate given as sr=', timeout, async function () {
    // at 44100 Hz the track has 1000 samples, enough for 300 peaks
    const original = await runCli([trackDirectory, 'constant', 'wav', '300', 'local', 'json', 'false'])
    assert.equal(original.code, 0)
    assert.equal(JSON.parse(original.stdout).peaks.length, 300)
    // at 11025 Hz only 250 samples are left
    const resampled = await runCli([trackDirectory, 'constant', 'wav', '300', 'local', 'json', 'sr=11025'])
    assert.equal(resampled.code, 1)
    assert.equal(resampled.stderr, 'not enough peaks in this song for a full wave\n')
})

await test('cli: exits with an error when the amount of parameters is wrong', timeout, async function () {
    const { code, stdout, stderr } = await runCli([trackDirectory, '868276', 'ogg'])
    assert.equal(code, 1)
    assert.equal(stdout, '')
    assert.match(stderr, /^invalid parameters length/)
})

await test('cli: exits with an error when the track does not exist', timeout, async function () {
    const { code, stdout, stderr } = await runCli([trackDirectory, 'missing', 'ogg', '200', 'local', 'json', 'false'])
    assert.equal(code, 1)
    assert.equal(stdout, '')
    assert.equal(stderr, 'the file does not exist\n')
})

await test('cli: uses an already downloaded track instead of downloading it again', timeout, async function () {
    const { code, stdout } = await runCli([trackDirectory, '868276', 'ogg', '200', 'jamendo', 'json', 'false'])
    assert.equal(code, 0)
    assertPeaksMatch(JSON.parse(stdout).peaks, monoPeaks)
})

await test('cli: accepts the output format and the format detection in upper case', timeout, async function () {
    const { code, stdout } = await runCli([trackDirectory, '868276', 'ogg', '200', 'local', 'JSON', 'TRUE'])
    assert.equal(code, 0)
    assertPeaksMatch(JSON.parse(stdout).peaks, stereoPeaks)
})

// peaks

await test('peaks: sums the loudness of the samples of each peak and converts the sums to percent of the loudest peak', timeout, async function () {
    // 10 samples for 5 peaks: 2 samples per peak, sums 200, 400, 600, 800, 1000
    const { error, peaks } = await getLocalPeaks({ trackId: 'steps', trackFormat: 'wav', peaksAmount: 5 })
    assert.equal(error, null)
    assert.deepEqual(peaks, [20, 40, 60, 80, 100])
})

await test('peaks: puts one sample in each peak when the track has exactly as many samples as peaks', { timeout: 10000 }, async function () {
    const { error, peaks } = await getLocalPeaks({ trackId: 'five', trackFormat: 'wav', peaksAmount: 5 })
    assert.equal(error, null)
    assert.deepEqual(peaks, [20, 40, 60, 80, 100])
})

await test('peaks: returns zeros for a silent track', timeout, async function () {
    const { error, peaks } = await getLocalPeaks({ trackId: 'silent', trackFormat: 'wav', peaksAmount: 5 })
    assert.equal(error, null)
    assert.deepEqual(peaks, [0, 0, 0, 0, 0])
})

await test('peaks: reports an error when the track has fewer samples than peaks', timeout, async function () {
    const { error } = await getLocalPeaks({ trackId: 'three', trackFormat: 'wav', peaksAmount: 5 })
    assert.equal(error, 'not enough peaks in this song for a full wave')
})

await test('peaks: reports an error when the track has no samples', timeout, async function () {
    const { error } = await getLocalPeaks({ trackId: 'empty', trackFormat: 'wav', peaksAmount: 5 })
    assert.equal(error, 'no output recieved')
})

await test('peaks: reports the ffmpeg error when the track cannot be decoded', timeout, async function () {
    const { error, peaks } = await getLocalPeaks({ trackId: 'corrupt', trackFormat: 'ogg', peaksAmount: 5 })
    assert.equal(peaks, undefined)
    assert.match(error, /^ffmpeg/)
    // the explanation of ffmpeg names the file
    assert.ok(error.includes('corrupt.ogg'), error)
})

await test('peaks: reports the ffprobe error when format detection is on and the track cannot be read', timeout, async function () {
    const { error, peaks } = await getLocalPeaks({ trackId: 'corrupt', trackFormat: 'ogg', peaksAmount: 5, detectFormat: true })
    assert.equal(peaks, undefined)
    assert.match(error, /^ffprobe/)
    assert.ok(error.includes('corrupt.ogg'), error)
})

await test('peaks: reports an error when format detection is on and the file has no audio', timeout, async function () {
    const { error, peaks } = await getLocalPeaks({ trackId: 'picture', trackFormat: 'bmp', peaksAmount: 5, detectFormat: true })
    assert.equal(peaks, undefined)
    assert.equal(error, 'the file has no audio stream')
})

await test('peaks: reports when ffmpeg is not installed', timeout, async function () {
    const { error } = await withoutPath(function () {
        return getLocalPeaks({ trackId: 'steps', trackFormat: 'wav', peaksAmount: 5 })
    })
    assert.match(error, /ffmpeg.*check it is installed and in the path/)
})

await test('peaks: reports when ffprobe is not installed and format detection is on', timeout, async function () {
    const { error } = await withoutPath(function () {
        return getLocalPeaks({ trackId: 'steps', trackFormat: 'wav', peaksAmount: 5, detectFormat: true })
    })
    assert.match(error, /ffprobe.*check it is installed and in the path/)
})

await test('peaks: logs the memory usage when logMemory is enabled', timeout, async function () {
    const log = mock.method(console, 'log', function () {})
    try {
        const audioDataAnalyzer = new AudioDataAnalyzer()
        audioDataAnalyzer.logMemory = true
        const peaks = await new Promise(function (resolve, reject) {
            audioDataAnalyzer.getPeaks(path.join(trackDirectory, 'steps.wav'), 5, function (error, peaks) {
                if (error) {
                    reject(new Error(error))
                } else {
                    resolve(peaks)
                }
            })
        })
        assert.deepEqual(peaks, [20, 40, 60, 80, 100])
        assert.ok(log.mock.callCount() > 0)
        assert.match(log.mock.calls[0].arguments[0], /^rss: [\d.]+, heapTotal: [\d.]+, heapUsed: [\d.]+/)
    } finally {
        log.mock.restore()
    }
})

await test('local: reports when the server directory does not exist', timeout, async function () {
    const { error } = await getLocalPeaks({ serverDirectory: path.join(trackDirectory, 'missing'), trackId: '868276' })
    assert.equal(error, 'the server directory does not exist')
})

// download

await test('download: creates the missing server directory, downloads the track from jamendo and returns its peaks', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'new-downloads')
    await withFakeJamendo({}, async function (requests) {
        const { error, peaks } = await getRemotePeaks({ serverDirectory, trackId: '868276', trackFormat: 'ogg', service: 'jamendo' })
        assert.equal(error, null)
        assertPeaksMatch(peaks, monoPeaks)
        assert.equal(requests.length, 1)
        assert.equal(requests[0].hostname, 'prod-1.storage.jamendo.com')
        assert.equal(requests[0].port, 443)
        assert.equal(requests[0].path, '/download/track/868276/ogg')
        assert.equal(requests[0].method, 'GET')
        assert.deepEqual(await fs.readFile(path.join(serverDirectory, '868276.ogg')), demoTrack)
    })
})

await test('download: requests the mp3 file of jamendo for the mp3 format', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'mp3-downloads')
    await withFakeJamendo({}, async function (requests) {
        const { error } = await getRemotePeaks({ serverDirectory, trackId: '868276', trackFormat: 'mp3' })
        assert.equal(error, null)
        assert.equal(requests[0].path, '/download/track/868276/mp31')
        assert.ok(existsSync(path.join(serverDirectory, '868276.mp3')))
    })
})

await test('download: requests the ogg file when no format is given', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'default-format-downloads')
    await withFakeJamendo({}, async function (requests) {
        const { error } = await getRemotePeaks({ serverDirectory, trackId: '868276' })
        assert.equal(error, null)
        assert.equal(requests[0].path, '/download/track/868276/ogg')
        assert.ok(existsSync(path.join(serverDirectory, '868276.ogg')))
    })
})

await test('download: uses the track that is already in the server directory', timeout, async function () {
    await withFakeJamendo({}, async function (requests) {
        const { error, peaks } = await getRemotePeaks({ serverDirectory: trackDirectory, trackId: '868276', trackFormat: 'ogg' })
        assert.equal(error, null)
        assertPeaksMatch(peaks, monoPeaks)
        assert.equal(requests.length, 0)
    })
})

await test('download: reports an error status of jamendo and keeps no file', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'not-found-downloads')
    await withFakeJamendo({ statusCode: 404, body: Buffer.from('<html>not found</html>') }, async function () {
        const { error, peaks } = await getRemotePeaks({ serverDirectory, trackId: '868276', trackFormat: 'ogg' })
        assert.equal(peaks, undefined)
        assert.match(String(error), /404/)
        assert.equal(existsSync(path.join(serverDirectory, '868276.ogg')), false)
    })
})

await test('download: reports a failed request and keeps no file', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'offline-downloads')
    const requestError = new Error('getaddrinfo ENOTFOUND prod-1.storage.jamendo.com')
    await withFakeJamendo({ requestError }, async function () {
        const { error, peaks } = await getRemotePeaks({ serverDirectory, trackId: '868276', trackFormat: 'ogg' })
        assert.equal(peaks, undefined)
        assert.equal(error, requestError)
        assert.equal(existsSync(path.join(serverDirectory, '868276.ogg')), false)
    })
})

await test('download: removes the partial file when the download breaks off', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'broken-downloads')
    const responseError = new Error('aborted')
    await withFakeJamendo({ responseError }, async function () {
        const { error, peaks } = await getRemotePeaks({ serverDirectory, trackId: '868276', trackFormat: 'ogg' })
        assert.equal(peaks, undefined)
        assert.equal(error, responseError)
        assert.equal(existsSync(path.join(serverDirectory, '868276.ogg')), false)
    })
})

await test('download: the whole track is on disc when the downloader calls back', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'complete-downloads')
    await fs.mkdir(serverDirectory)
    await withFakeJamendo({}, async function () {
        const fileSize = await new Promise(function (resolve, reject) {
            const options = {
                serverDirectory,
                fileName: '868276.ogg',
                method: 'GET',
                remoteHost: 'prod-1.storage.jamendo.com',
                remotePath: '/download/track/868276/ogg'
            }
            new FileDownloader().writeToDisc(options, function (error, filePath) {
                if (error) {
                    reject(new Error(String(error)))
                } else {
                    // read synchronously, before any other write could happen
                    resolve(statSync(filePath).size)
                }
            })
        })
        assert.equal(fileSize, demoTrack.length)
    })
})

await test('download: reports when the server directory cannot be created', timeout, async function () {
    // a directory inside of a file can not get created
    const serverDirectory = path.join(trackDirectory, 'five.wav', 'downloads')
    await withFakeJamendo({}, async function (requests) {
        const { error, peaks } = await getRemotePeaks({ serverDirectory, trackId: '868276', trackFormat: 'ogg' })
        assert.equal(peaks, undefined)
        assert.match(error.code, /^(ENOTDIR|ENOENT)$/)
        assert.equal(requests.length, 0)
    })
})

await test('download: reports when the track cannot be saved', timeout, async function () {
    await withFakeJamendo({}, async function () {
        // the track id points into a directory that does not exist
        const { error, peaks } = await getRemotePeaks({ serverDirectory: trackDirectory, trackId: 'missing/868276', trackFormat: 'ogg' })
        assert.equal(peaks, undefined)
        assert.equal(error.code, 'ENOENT')
    })
})

await test('local: the service name local is not case sensitive', timeout, async function () {
    await withFakeJamendo({}, async function (requests) {
        // the local service reports a missing track instead of downloading it
        const { error } = await getPeaks({ serverDirectory: trackDirectory, trackId: 'missing', service: 'LOCAL' })
        assert.equal(error, 'the file does not exist')
        assert.equal(requests.length, 0)
    })
})

await test('download: the track format is not case sensitive', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'upper-case-downloads')
    await withFakeJamendo({}, async function (requests) {
        const { error } = await getPeaks({ serverDirectory, trackId: '868276', trackFormat: 'OGG', service: 'jamendo' })
        assert.equal(error, null)
        assert.equal(requests[0].path, '/download/track/868276/ogg')
    })
})

await test('download: uses jamendo for an unknown service name', timeout, async function () {
    const serverDirectory = path.join(trackDirectory, 'unknown-service-downloads')
    await withFakeJamendo({}, async function (requests) {
        // the readme uses jamendo.com as service name
        const { error } = await getPeaks({ serverDirectory, trackId: '868276', trackFormat: 'ogg', service: 'jamendo.com' })
        assert.equal(error, null)
        assert.equal(requests[0].hostname, 'prod-1.storage.jamendo.com')
        assert.equal(requests[0].path, '/download/track/868276/ogg')
    })
})

await test('download: reports a missing track id', timeout, async function () {
    await withFakeJamendo({}, async function (requests) {
        const { error } = await getRemotePeaks({ serverDirectory: trackDirectory })
        assert.equal(error, 'please specify at least a trackId')
        assert.equal(requests.length, 0)
    })
})

// server

const { createWaveformServer } = await import('../server/bootstrap.js')

const server = createWaveformServer()
await new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', resolve)
})
const port = server.address().port

function query(parameters) {
    return new URLSearchParams(parameters).toString()
}

await test('server: shows the readme as home page', timeout, async function () {
    const { status, headers, body } = await httpGet(port, '/')
    assert.equal(status, 200)
    assert.equal(headers['content-type'], 'text/html')
    assert.ok(body.toString().includes('<h1>waveform-data-generator</h1>'))
})

await test('server: responds with 404 when the readme cannot be read', timeout, async function () {
    const nodeFs = (await import('node:fs')).default
    const readFileMock = mock.method(nodeFs, 'readFile', function (file, options, callback) {
        callback(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))
    })
    syncBuiltinESMExports()
    try {
        const { status } = await httpGet(port, '/')
        assert.equal(status, 404)
    } finally {
        readFileMock.mock.restore()
        syncBuiltinESMExports()
    }
})

await test('server: returns the peaks of a track as json', timeout, async function () {
    const { status, headers, body } = await httpGet(port, '/getwavedata?' + query({ trackId: '868276', trackFormat: 'ogg', serverDirectory: trackDirectory, service: 'local' }))
    assert.equal(status, 200)
    assert.equal(headers['content-type'], 'application/json')
    assertPeaksMatch(JSON.parse(body).peaks, monoPeaks)
})

await test('server: returns the peaks of all channels when detectFormat is true', timeout, async function () {
    const { status, body } = await httpGet(port, '/getwavedata?' + query({ trackId: '868276', serverDirectory: trackDirectory, service: 'local', detectFormat: 'true' }))
    assert.equal(status, 200)
    assertPeaksMatch(JSON.parse(body).peaks, stereoPeaks)
})

await test('server: returns as many peaks as requested', timeout, async function () {
    const { status, body } = await httpGet(port, '/getwavedata?' + query({ trackId: 'steps', trackFormat: 'wav', serverDirectory: trackDirectory, service: 'local', peaksAmount: '5' }))
    assert.equal(status, 200)
    assert.deepEqual(JSON.parse(body), { peaks: [20, 40, 60, 80, 100] })
})

await test('server: does not download anything for the local service', timeout, async function () {
    await withFakeJamendo({}, async function (requests) {
        const { status, headers, body } = await httpGet(port, '/getwavedata?' + query({ trackId: 'missing', serverDirectory: trackDirectory, service: 'local' }))
        assert.equal(status, 500)
        assert.equal(headers['content-type'], 'application/json')
        assert.deepEqual(JSON.parse(body), { error: 'the file does not exist' })
        assert.equal(requests.length, 0)
    })
})

await test('server: responds with a json error when the track id is missing', timeout, async function () {
    const { status, body } = await httpGet(port, '/getwavedata')
    assert.equal(status, 500)
    assert.deepEqual(JSON.parse(body), { error: 'please specify at least a trackId' })
})

await test('server: responds with an error when the amount of peaks is not a positive number', timeout, async function () {
    for (const peaksAmount of ['abc', '0', '-5']) {
        const { status, body } = await httpGet(port, '/getwavedata?' + query({ trackId: 'steps', trackFormat: 'wav', serverDirectory: trackDirectory, service: 'local', peaksAmount }))
        assert.equal(status, 500, 'peaksAmount ' + peaksAmount)
        assert.deepEqual(JSON.parse(body), { error: 'peaksAmount has to be a positive integer' })
    }
})

await test('server: responds with 404 for unknown pages', timeout, async function () {
    const { status, headers } = await httpGet(port, '/unknown')
    assert.equal(status, 404)
    assert.equal(headers['content-type'], 'text/html')
})

await new Promise(function (resolve) {
    server.close(resolve)
})

await test('server: starts on the port of the PORT variable from any working directory, without warnings', timeout, async function () {
    // port 0 lets the system pick a free port, the server logs which one
    const serverProcess = spawn(process.execPath, [path.join(rootDirectory, 'server.js')], {
        cwd: trackDirectory,
        env: { ...process.env, PORT: '0', HOSTNAME: '127.0.0.1' }
    })
    let stderr = ''
    serverProcess.stderr.on('data', function (data) {
        stderr += data
    })
    try {
        const serverPort = await new Promise(function (resolve, reject) {
            let stdout = ''
            serverProcess.stdout.on('data', function (data) {
                stdout += data
                const match = stdout.match(/port: (\d+)/)
                if (match) {
                    resolve(Number(match[1]))
                }
            })
            serverProcess.on('exit', function () {
                reject(new Error('the server stopped: ' + stderr))
            })
        })
        assert.notEqual(serverPort, 0)
        const { status, body } = await httpGet(serverPort, '/')
        assert.equal(status, 200)
        assert.ok(body.toString().includes('<h1>waveform-data-generator</h1>'))
        assert.equal(stderr, '')
    } finally {
        // wait until the server is gone, on windows its working directory
        // (the temporary directory) can not get removed before that
        if (serverProcess.exitCode === null && serverProcess.signalCode === null) {
            await new Promise(function (resolve) {
                serverProcess.once('exit', resolve)
                serverProcess.kill()
            })
        }
    }
})

// package

await test('package: contains only the generator, not the demo song, the tests or the development files', timeout, async function () {
    const stdout = await new Promise(function (resolve, reject) {
        // a dry run only lists the files, it does not create a package
        exec('npm pack --dry-run --json', { cwd: rootDirectory }, function (error, stdout) {
            if (error) {
                reject(error)
            } else {
                resolve(stdout)
            }
        })
    })
    // npm 12 returns an object with the package name as key, older
    // versions an array, Object.values works with both
    const files = Object.values(JSON.parse(stdout))[0].files.map(function (file) {
        return file.path
    })
    // the server renders the readme as its home page
    for (const file of ['cli.js', 'server.js', 'server/bootstrap.js', 'server/library/waveformData.js', 'README.md']) {
        assert.ok(files.includes(file), file + ' is missing')
    }
    const unexpected = files.filter(function (file) {
        return !/^(cli\.js|server\.js|server\/.+\.js|README\.md|LICENSE|package\.json)$/.test(file)
    })
    assert.deepEqual(unexpected, [])
})
