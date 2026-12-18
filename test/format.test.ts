import assert from 'node:assert/strict'
import test from 'node:test'
import { detectFormat, headLength } from '../src/format.js'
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
    ['rf64 (a wav larger than 4 GB)', bytes('RF64', 0xFF, 0xFF, 0xFF, 0xFF, 'WAVE'), 'rf64'],
    ['riff that is not a wav (avi)', bytes('RIFF', 0x24, 0, 0, 0, 'AVI '), undefined],
    ['an id3 tag with nothing behind it', bytes('ID3', 4, 0, 0, 0, 0, 0, 0, 0, 0), undefined],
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

// an ID3v2 tag of the given size (the size is a syncsafe integer), followed by the given bytes
function id3(size: number, behind: number[], flags = 0): Uint8Array {
    const tag = [0x49, 0x44, 0x33, 4, 0, flags, (size >> 21) & 0x7F, (size >> 14) & 0x7F, (size >> 7) & 0x7F, size & 0x7F]
    const footer = (flags & 0x10) === 0 ? [] : new Array<number>(10).fill(0)
    return new Uint8Array([...tag, ...new Array<number>(size).fill(0), ...footer, ...behind])
}

const behindTag: [string, Uint8Array, AudioFormat | undefined][] = [
    ['mp3 frame behind an id3 tag', id3(300, [0xFF, 0xFB, 0x90, 0x64, 0, 0, 0, 0, 0, 0, 0, 0]), 'mp3'],
    ['flac behind an id3 tag', id3(20, [...bytes('fLaC', 0, 0, 0, 0x22, 0, 0, 0, 0)]), 'flac'],
    ['aac adts frame behind an id3 tag', id3(20, [0xFF, 0xF1, 0x50, 0x80, 0, 0, 0, 0, 0, 0, 0, 0]), undefined],
    ['random bytes behind an id3 tag', id3(20, [0x12, 0x34, 0x56, 0x78, 0x9A, 0xBC, 0xDE, 0xF0, 1, 2, 3, 4]), undefined],
    ['mp3 frame behind an id3 tag with a footer', id3(30, [0xFF, 0xFB, 0x90, 0x64, 0, 0, 0, 0, 0, 0, 0, 0], 0x10), 'mp3'],
    ['an id3 tag that is cut off', id3(300, []).slice(0, 100), undefined],
    ['mp3 frame with a reserved version', bytes(0xFF, 0xEB, 0x90, 0x64, 0, 0, 0, 0, 0, 0, 0, 0), undefined],
    ['mp3 frame with the bitrate index 15', bytes(0xFF, 0xFB, 0xF0, 0x64, 0, 0, 0, 0, 0, 0, 0, 0), undefined],
    ['mp3 frame with the sample rate index 3', bytes(0xFF, 0xFB, 0x9C, 0x64, 0, 0, 0, 0, 0, 0, 0, 0), undefined],
]

for (const [name, head, expected] of behindTag) {
    await test(`format: ${name}`, () => {
        assert.equal(detectFormat(head), expected)
    })
}

await test('format: the number of bytes needed to see the format behind an id3 tag', () => {
    assert.equal(headLength(bytes('RIFF', 0, 0, 0, 0, 'WAVE')), 12)
    assert.equal(headLength(id3(300, [])), 10 + 300 + 12)
    assert.equal(headLength(id3(30, [], 0x10)), 10 + 30 + 10 + 12)
    // a tag can not make the head longer than 16 MiB
    assert.equal(headLength(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0x7F, 0x7F, 0x7F, 0x7F])), 16 * 1024 * 1024)
})
