/**
 * The audio to analyze: a file path, a URL (file:, http: or https:), the
 * bytes of the file, a Blob, or a stream of bytes (a web ReadableStream or
 * any async iterable, which includes Node.js streams).
 */
export type AudioInput = string | URL | Uint8Array | ArrayBuffer | Blob | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;
/** The audio formats recognized by their first bytes. */
export type AudioFormat = 'wav' | 'mp3' | 'ogg' | 'flac' | 'mp4' | 'webm';
/** The encoded audio a decoder receives. */
export interface EncodedAudio {
    /** The bytes of the file, chunk by chunk. */
    bytes: AsyncIterable<Uint8Array>;
    /** The path of the file, when the input was a file path or a file: URL. */
    path?: string;
}
//# sourceMappingURL=types.d.ts.map