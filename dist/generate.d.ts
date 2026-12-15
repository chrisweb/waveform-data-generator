import type { AudioInput, GeneratePeaksOptions, MixedPeaksResult, SeparatePeaksResult } from './types.js';
/**
 * Computes the peaks of an audio file, decoded with the decoder plugin (or the
 * first of the decoder plugins) that can decode its format.
 */
export declare function generatePeaks(input: AudioInput, options: GeneratePeaksOptions & {
    channels: 'separate';
}): Promise<SeparatePeaksResult>;
export declare function generatePeaks(input: AudioInput, options: GeneratePeaksOptions): Promise<MixedPeaksResult>;
//# sourceMappingURL=generate.d.ts.map