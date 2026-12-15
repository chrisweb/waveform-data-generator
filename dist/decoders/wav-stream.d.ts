import type { DecodedChunk } from '../types.js';
/**
 * Reads the 32-bit float WAV stream ffmpeg writes to a pipe, chunk by chunk;
 * the bytes of a sample split between two chunks carry over.
 */
export declare function readFloatWavStream(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<DecodedChunk>;
//# sourceMappingURL=wav-stream.d.ts.map