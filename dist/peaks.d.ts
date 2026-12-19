import { WaveformError } from './errors.js';
import { type ResolvedPeaksOptions } from './options.js';
import type { DecodedAudio, DecodedChunk, MixedPeaksResult, PeaksOptions, PeaksResult, SeparatePeaksResult } from './types.js';
/** Folds decoded audio, chunk by chunk, into peaks. */
export interface PeaksAccumulator {
    add(chunk: DecodedChunk): void;
    finish(): PeaksResult;
}
/**
 * Who produced the decoded audio decides whose fault its problems are: the
 * caller of computePeaks, or the decoder inside generatePeaks.
 */
export interface AudioProblems {
    /** decoded audio of the wrong shape: no channel, channels of different lengths, a bad or changing sample rate or channel count */
    shape(message: string): WaveformError;
    /** samples that are not numbers (NaN, Infinity) */
    samples(message: string): WaveformError;
}
/** The problems of the decoded audio given to computePeaks: the caller's argument. */
export declare const argumentProblems: AudioProblems;
export declare function createPeaksAccumulator(options: ResolvedPeaksOptions, problems: AudioProblems): PeaksAccumulator;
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