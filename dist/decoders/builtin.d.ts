import type { DecoderPlugin } from '../types.js';
/**
 * Decodes WAV (with @audio/decode-wav) and MP3 (with mpg123-decoder, which is
 * WebAssembly) in-process, chunk by chunk; it needs no ffmpeg. What the two
 * libraries throw is a DecodeFailedError: data they can not decode.
 */
export declare function builtinDecoder(): DecoderPlugin;
//# sourceMappingURL=builtin.d.ts.map