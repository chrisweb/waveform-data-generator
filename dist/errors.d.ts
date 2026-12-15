/** The stable code of every error this package throws. */
export type ErrorCode = 'ERR_INVALID_OPTION' | 'ERR_INVALID_INPUT' | 'ERR_DOWNLOAD_FAILED' | 'ERR_UNSUPPORTED_FORMAT' | 'ERR_DECODER_UNAVAILABLE' | 'ERR_DECODE_FAILED' | 'ERR_NO_AUDIO' | 'ERR_NOT_ENOUGH_SAMPLES';
/** The base class of every error this package throws, check `code` to tell them apart. */
export declare class WaveformError extends Error {
    readonly code: ErrorCode;
    constructor(code: ErrorCode, message: string, options?: ErrorOptions);
}
/** An option has an invalid value. */
export declare class InvalidOptionError extends WaveformError {
    readonly option: string;
    constructor(option: string, message: string, options?: ErrorOptions);
}
/** The input can not be read, for example a file that does not exist. */
export declare class InvalidInputError extends WaveformError {
    constructor(message: string, options?: ErrorOptions);
}
/**
 * Downloading a URL failed: the server responded with an error status, or
 * (status undefined) there was no response, the cause tells why.
 */
export declare class DownloadFailedError extends WaveformError {
    readonly url: string;
    readonly status: number | undefined;
    constructor(url: string, status: number | undefined, options?: ErrorOptions);
}
/** None of the decoders can decode the format of the audio. */
export declare class UnsupportedFormatError extends WaveformError {
    readonly format: string | undefined;
    readonly decoders: readonly string[];
    constructor(format: string | undefined, decoders: readonly string[], options?: ErrorOptions);
}
/** A decoder can not run, for example because ffmpeg is not installed. */
export declare class DecoderUnavailableError extends WaveformError {
    readonly decoder: string;
    constructor(decoder: string, message: string, options?: ErrorOptions);
}
/** A decoder failed to decode the audio, for example because the file is damaged. */
export declare class DecodeFailedError extends WaveformError {
    readonly decoder: string;
    constructor(decoder: string, message: string, options?: ErrorOptions);
}
/** The input contains no audio. */
export declare class NoAudioError extends WaveformError {
    constructor(message: string, options?: ErrorOptions);
}
/** The audio has fewer samples than the number of peaks requested. */
export declare class NotEnoughSamplesError extends WaveformError {
    readonly samples: number;
    readonly peaks: number;
    constructor(samples: number, peaks: number, options?: ErrorOptions);
}
//# sourceMappingURL=errors.d.ts.map