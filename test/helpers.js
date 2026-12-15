import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { request } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const rootDirectory = fileURLToPath(new URL('../', import.meta.url))
export const demoTrackPath = fileURLToPath(new URL('../demo/868276.ogg', import.meta.url))

export async function readFixturePeaks(name) {
    const fixture = await fs.readFile(new URL('fixtures/' + name, import.meta.url), 'utf8')
    return JSON.parse(fixture).peaks
}

// the fixtures got created with one ffmpeg build, other builds (in CI for
// example) can round a sample differently, so a peak may be off by one
export function assertPeaksMatch(actual, expected) {
    assert.equal(actual.length, expected.length, 'amount of peaks')
    actual.forEach(function (peak, index) {
        assert.ok(
            Math.abs(peak - expected[index]) <= 1,
            'peak ' + index + ' is ' + peak + ', expected ' + expected[index]
        )
    })
}

export async function createTemporaryDirectory() {
    return fs.mkdtemp(path.join(os.tmpdir(), 'waveform-test-'))
}

// a mono, 16 bit, 44100 Hz wav file, ffmpeg decodes it to the exact
// same samples, which lets the tests calculate the expected peaks by hand
export function createWav(samples) {
    const data = Buffer.alloc(samples.length * 2)
    samples.forEach(function (sample, index) {
        data.writeInt16LE(sample, index * 2)
    })
    const header = Buffer.alloc(44)
    header.write('RIFF', 0)
    header.writeUInt32LE(36 + data.length, 4)
    header.write('WAVE', 8)
    header.write('fmt ', 12)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(1, 22)
    header.writeUInt32LE(44100, 24)
    header.writeUInt32LE(44100 * 2, 28)
    header.writeUInt16LE(2, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36)
    header.writeUInt32LE(data.length, 40)
    return Buffer.concat([header, data])
}

// a 1x1 pixel bitmap, a valid media file that has no audio stream
export function createBitmap() {
    const bitmap = Buffer.alloc(58)
    bitmap.write('BM', 0)
    bitmap.writeUInt32LE(58, 2)
    bitmap.writeUInt32LE(54, 10)
    bitmap.writeUInt32LE(40, 14)
    bitmap.writeInt32LE(1, 18)
    bitmap.writeInt32LE(1, 22)
    bitmap.writeUInt16LE(1, 26)
    bitmap.writeUInt16LE(24, 28)
    bitmap.writeUInt32LE(4, 34)
    return bitmap
}

export function runCli(parameters) {
    return new Promise(function (resolve) {
        execFile(process.execPath, ['cli.js', ...parameters], { cwd: rootDirectory }, function (error, stdout, stderr) {
            resolve({ code: error ? error.code : 0, stdout, stderr })
        })
    })
}

// returns the body as a buffer, and fails after 30 seconds instead of
// waiting forever for a server that never responds
export function httpGet(port, requestPath) {
    return new Promise(function (resolve, reject) {
        const httpRequest = request({ host: '127.0.0.1', port, path: requestPath, timeout: 30000 }, function (response) {
            const chunks = []
            response.on('data', function (chunk) {
                chunks.push(chunk)
            })
            response.on('end', function () {
                resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) })
            })
        })
        httpRequest.on('timeout', function () {
            httpRequest.destroy(new Error('no response within 30 seconds'))
        })
        httpRequest.on('error', reject)
        httpRequest.end()
    })
}
