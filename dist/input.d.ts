import type { AudioInput, EncodedAudio } from './types.js';
/**
 * Turns any AudioInput into a stream of bytes; for file paths and file: URLs
 * it also returns the path, which a decoder like ffmpeg can read directly.
 */
export declare function openInput(input: AudioInput, signal?: AbortSignal): Promise<EncodedAudio>;
/**
 * Reads the first bytes of a stream without losing them: the returned stream
 * still yields every byte, the peeked ones included.
 */
export declare function peek(bytes: AsyncIterable<Uint8Array>, length: number): Promise<{
    head: Uint8Array;
    bytes: AsyncIterable<Uint8Array>;
}>;
//# sourceMappingURL=input.d.ts.map