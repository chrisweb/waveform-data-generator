import type { AudioFormat } from './types.js';
/**
 * Recognizes the format of the audio by its first bytes, never by the
 * file extension; needs at most the first 12 bytes.
 */
export declare function detectFormat(head: Uint8Array): AudioFormat | undefined;
//# sourceMappingURL=format.d.ts.map