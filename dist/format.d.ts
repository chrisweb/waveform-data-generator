import type { AudioFormat } from './types.js';
/**
 * The number of bytes detectFormat needs, given the first 10 bytes: 12, or
 * more when an ID3 tag comes first (the format is behind it).
 */
export declare function headLength(start: Uint8Array): number;
/**
 * Recognizes the format of the audio by its first bytes (behind an ID3 tag,
 * when there is one), never by the file extension.
 */
export declare function detectFormat(head: Uint8Array): AudioFormat | undefined;
//# sourceMappingURL=format.d.ts.map