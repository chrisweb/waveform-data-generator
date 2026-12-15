import assert from 'node:assert/strict'
import test from 'node:test'
import { detectFormat } from '../src/format.js'
import type { AudioFormat } from '../src/types.js'

function bytes(...values: (number | string)[]): Uint8Array {
    const result: number[] = []
    for (const value of values) {
        if (typeof value === 'string') {
            // the texts are ASCII, one byte per character
            for (let index = 0; index < value.length; index++) {
                result.push(value.charCodeAt(index))
            }
        } else {
            result.push(value)
        }
    }
    return new Uint8Array(result)
}

const cases: [string, Uint8Array, AudioFormat | undefined][] = [
    ['wav', bytes('RIFF', 0x24, 0, 0, 0, 'WAVE'), 'wav'],
    ['wav as rf64', bytes('RF64', 0xFF, 0xFF, 0xFF, 0xFF, 'WAVE'), 'wav'],
    ['riff that is not a wav (avi)', bytes('RIFF', 0x24, 0, 0, 0, 'AVI '), undefined],
    ['mp3 with an id3 tag', bytes('ID3', 4, 0, 0, 0, 0, 0, 0, 0, 0), 'mp3'],
    ['mp3 frame (mpeg 1 layer 3)', bytes(0xFF, 0xFB, 0x90, 0x64, 0, 0, 0, 0, 0, 0, 0, 0), 'mp3'],
    ['mp3 frame (mpeg 2 layer 3)', bytes(0xFF, 0xF3, 0x48, 0xC4, 0, 0, 0, 0, 0, 0, 0, 0), 'mp3'],
    ['aac adts frame (layer bits 0)', bytes(0xFF, 0xF1, 0x50, 0x80, 0, 0, 0, 0, 0, 0, 0, 0), undefined],
    ['ogg', bytes('OggS', 0, 2, 0, 0, 0, 0, 0, 0), 'ogg'],
    ['flac', bytes('fLaC', 0, 0, 0, 0x22, 0, 0, 0, 0), 'flac'],
    ['mp4 / m4a', bytes(0, 0, 0, 0x20, 'ftyp', 'M4A '), 'mp4'],
    ['webm / mkv', bytes(0x1A, 0x45, 0xDF, 0xA3, 0, 0, 0, 0, 0, 0, 0, 0), 'webm'],
    ['text', bytes('this is not audio\n'), undefined],
    ['only 2 bytes', bytes(0xFF, 0xFB), undefined],
    ['nothing', bytes(), undefined],
]

for (const [name, head, expected] of cases) {
    await test(`format: ${name}`, () => {
        assert.equal(detectFormat(head), expected)
    })
}
