import type { AudioInput, DecoderPlugin, GeneratePeaksOptions, MixedPeaksResult, PeaksResult, SeparatePeaksResult } from './types.js';
export declare function isDecoderPlugin(value: unknown): value is DecoderPlugin;
/**
 * Computes the peaks of an audio file, decoded with the decoder plugin (or the
 * first of the decoder plugins) that can decode its format.
 */
export declare function generatePeaks(input: AudioInput, options: GeneratePeaksOptions & {
    channels: 'separate';
}): Promise<SeparatePeaksResult>;
export declare function generatePeaks(input: AudioInput, options: GeneratePeaksOptions & {
    channels?: 'mix';
}): Promise<MixedPeaksResult>;
export declare function generatePeaks(input: AudioInput, options: GeneratePeaksOptions): Promise<PeaksResult>;
//# sourceMappingURL=generate.d.ts.map