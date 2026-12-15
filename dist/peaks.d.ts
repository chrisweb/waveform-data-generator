import { type ResolvedPeaksOptions } from './options.js';
import type { DecodedAudio, DecodedChunk, MixedPeaksResult, PeaksOptions, PeaksResult, SeparatePeaksResult } from './types.js';
/** Folds decoded audio, chunk by chunk, into peaks. */
export interface PeaksAccumulator {
    add(chunk: DecodedChunk): void;
    finish(): PeaksResult;
}
export declare function createPeaksAccumulator(options: ResolvedPeaksOptions): PeaksAccumulator;
/**
 * Computes the peaks of audio that is already decoded, synchronously.
 */
export declare function computePeaks(audio: DecodedAudio, options: PeaksOptions & {
    channels: 'separate';
}): SeparatePeaksResult;
export declare function computePeaks(audio: DecodedAudio, options?: PeaksOptions & {
    channels?: 'mix';
}): MixedPeaksResult;
export declare function computePeaks(audio: DecodedAudio, options?: PeaksOptions): PeaksResult;
//# sourceMappingURL=peaks.d.ts.map