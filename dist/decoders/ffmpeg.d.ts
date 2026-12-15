import type { DecoderPlugin } from '../types.js';
export interface FfmpegDecoderOptions {
    /** The ffmpeg binary, `ffmpeg` (found through the PATH) by default. */
    ffmpegPath?: string;
    /** Resamples the audio first, a lower sample rate decodes long files faster. */
    sampleRate?: number;
}
/**
 * Decodes any format ffmpeg reads, streaming: the audio never has to be in
 * memory as a whole. Needs the ffmpeg binary.
 */
export declare function ffmpegDecoder(options?: FfmpegDecoderOptions): DecoderPlugin;
//# sourceMappingURL=ffmpeg.d.ts.map