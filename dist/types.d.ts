/**
 * The audio to analyze: a file path, a URL (file:, http: or https:), the
 * bytes of the file, a Blob, or a stream of bytes (a web ReadableStream or
 * any async iterable, which includes Node.js streams).
 */
export type AudioInput = string | URL | Uint8Array | ArrayBuffer | Blob | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;
/** The audio formats recognized by their first bytes; rf64 is a wav larger than 4 GB. */
export type AudioFormat = 'wav' | 'rf64' | 'mp3' | 'ogg' | 'flac' | 'mp4' | 'webm';
/**
 * How the loudness of a peak gets measured: `average` is the mean of the
 * absolute sample values (version 1), `rms` the root mean square.
 */
export type PeaksMethod = 'average' | 'rms';
/** `mix` averages the channels sample by sample, `separate` measures every channel. */
export type ChannelMode = 'mix' | 'separate';
export interface PeaksOptions {
    /** The number of peaks, 200 by default. */
    peaks?: number;
    /** `average` by default. */
    method?: PeaksMethod;
    /** `mix` by default. */
    channels?: ChannelMode;
}
/** Decoded audio: one Float32Array of samples (-1 to 1) per channel. */
export interface DecodedChunk {
    channelData: readonly Float32Array[];
    sampleRate: number;
}
/** All of the decoded audio of a track, in one chunk. */
export type DecodedAudio = DecodedChunk;
interface PeaksResultBase {
    /** The length of the audio, in seconds. */
    duration: number;
    /** The sample rate of the decoded audio. */
    sampleRate: number;
    /** The number of channels of the audio. */
    channelCount: number;
}
export interface MixedPeaksResult extends PeaksResultBase {
    channels: 'mix';
    /** Integers from 0 to 100, relative to the loudest peak. */
    peaks: number[];
}
export interface SeparatePeaksResult extends PeaksResultBase {
    channels: 'separate';
    /** One list per channel, integers from 0 to 100, relative to the loudest peak of all channels. */
    peaks: number[][];
}
export type PeaksResult = MixedPeaksResult | SeparatePeaksResult;
/** The encoded audio a decoder receives. */
export interface EncodedAudio {
    /** The bytes of the file, chunk by chunk. */
    bytes: AsyncIterable<Uint8Array>;
    /** The path of the file, when the input was a file path or a file: URL. */
    path?: string;
}
export interface DecodeOptions {
    /** The format recognized by the first bytes, undefined when unknown. */
    format: AudioFormat | undefined;
    /** Stops decoding when it gets aborted. */
    signal?: AbortSignal;
}
/**
 * Turns encoded audio into decoded audio. The package has two: ffmpegDecoder()
 * from waveform-data-generator/ffmpeg and builtinDecoder() from
 * waveform-data-generator/builtin.
 */
export interface DecoderPlugin {
    /** The name used in error messages. */
    readonly name: string;
    /** Whether this decoder can decode the format, which is undefined when it is unknown. */
    canDecode(format: AudioFormat | undefined): boolean;
    /** Decodes the audio, chunk by chunk; stopping the iteration early has to release every resource. */
    decode(input: EncodedAudio, options: DecodeOptions): AsyncIterable<DecodedChunk>;
}
export interface GeneratePeaksOptions extends PeaksOptions {
    /** The decoder, or a list of decoders: the first one that can decode the format gets used. */
    decoder: DecoderPlugin | readonly DecoderPlugin[];
    /** Stops reading, downloading and decoding when it gets aborted. */
    signal?: AbortSignal;
}
export {};
//# sourceMappingURL=types.d.ts.map