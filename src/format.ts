import type { AudioFormat } from './types.js'

// the first bytes of the format behind an ID3 tag
const formatHeadLength = 12
// a tag (with its pictures) can be large, but the head stays bounded
const maximumHeadLength = 16 * 1024 * 1024

function hasText(head: Uint8Array, offset: number, text: string): boolean {
    if (head.length < offset + text.length) {
        return false
    }
    for (let index = 0; index < text.length; index++) {
        if (head[offset + index] !== text.charCodeAt(index)) {
            return false
        }
    }
    return true
}

/** The length of the ID3v2 tag at the start, 0 when there is none. */
export function id3TagLength(head: Uint8Array): number {
    if (!hasText(head, 0, 'ID3') || head.length < 10) {
        return 0
    }
    // the size is a syncsafe integer: 7 bits per byte
    const size = (((head[6] as number) & 0x7F) << 21) | (((head[7] as number) & 0x7F) << 14) | (((head[8] as number) & 0x7F) << 7) | ((head[9] as number) & 0x7F)
    const footer = ((head[5] as number) & 0x10) === 0 ? 0 : 10
    return 10 + size + footer
}

/**
 * A valid MPEG audio frame header: the frame sync, a version that is not
 * reserved, a layer (an AAC ADTS frame has the same sync with layer 0), and
 * a bitrate and a sample rate that are not reserved.
 */
function isMp3Frame(head: Uint8Array): boolean {
    if (head.length < 4) {
        return false
    }
    const [first, second, third] = head as unknown as [number, number, number]
    const version = (second >> 3) & 3
    const layer = (second >> 1) & 3
    const bitrate = third >> 4
    const sampleRate = (third >> 2) & 3
    return first === 0xFF && (second & 0xE0) === 0xE0 && version !== 1 && layer !== 0 && bitrate !== 15 && sampleRate !== 3
}

/**
 * The number of bytes detectFormat needs, given the first 10 bytes: 12, or
 * more when an ID3 tag comes first (the format is behind it).
 */
export function headLength(start: Uint8Array): number {
    return Math.min(id3TagLength(start) + formatHeadLength, maximumHeadLength)
}

/**
 * Recognizes the format of the audio by its first bytes (behind an ID3 tag,
 * when there is one), never by the file extension.
 */
export function detectFormat(head: Uint8Array): AudioFormat | undefined {
    const tagLength = id3TagLength(head)
    if (tagLength > 0) {
        // a tag that is cut off has nothing behind it
        return detectFormat(head.subarray(Math.min(tagLength, head.length)))
    }
    if (hasText(head, 0, 'RIFF') && hasText(head, 8, 'WAVE')) {
        return 'wav'
    }
    if (hasText(head, 0, 'RF64') && hasText(head, 8, 'WAVE')) {
        return 'rf64'
    }
    if (isMp3Frame(head)) {
        return 'mp3'
    }
    if (hasText(head, 0, 'OggS')) {
        return 'ogg'
    }
    if (hasText(head, 0, 'fLaC')) {
        return 'flac'
    }
    if (hasText(head, 4, 'ftyp')) {
        return 'mp4'
    }
    if (hasText(head, 0, '\u001AEß£')) {
        return 'webm'
    }
    return undefined
}
