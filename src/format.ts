import type { AudioFormat } from './types.js'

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

function isMp3Frame(head: Uint8Array): boolean {
    const first = head[0]
    const second = head[1]
    if (first === undefined || second === undefined || head.length < 4) {
        return false
    }
    // 11 bits of frame sync, then the layer bits, which are 0 for an
    // AAC ADTS frame (that has the same frame sync)
    return first === 0xFF && (second & 0xE0) === 0xE0 && ((second >> 1) & 3) !== 0
}

/**
 * Recognizes the format of the audio by its first bytes, never by the
 * file extension; needs at most the first 12 bytes.
 */
export function detectFormat(head: Uint8Array): AudioFormat | undefined {
    if ((hasText(head, 0, 'RIFF') || hasText(head, 0, 'RF64')) && hasText(head, 8, 'WAVE')) {
        return 'wav'
    }
    if (hasText(head, 0, 'ID3') || isMp3Frame(head)) {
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
