import type { DecoderPlugin } from '../types.js';
/**
 * Decodes WAV (with @audio/decode-wav) and MP3 (with mpg123-decoder, which is
 * WebAssembly) in-process, chunk by chunk; it needs no ffmpeg. Errors of the
 * two libraries get reported as a DecodeFailedError by generatePeaks.
 */
export declare function builtinDecoder(): DecoderPlugin;
//# sourceMappingURL=builtin.d.ts.map