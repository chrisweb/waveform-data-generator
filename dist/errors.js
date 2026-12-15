/** The base class of every error this package throws, check `code` to tell them apart. */
export class WaveformError extends Error {
    code;
    constructor(code, message, options) {
        super(message, options);
        this.code = code;
        this.name = new.target.name;
    }
}
/** An option has an invalid value. */
export class InvalidOptionError extends WaveformError {
    option;
    constructor(option, message, options) {
        super('ERR_INVALID_OPTION', message, options);
        this.option = option;
    }
}
/** The input can not be read, for example a file that does not exist. */
export class InvalidInputError extends WaveformError {
    constructor(message, options) {
        super('ERR_INVALID_INPUT', message, options);
    }
}
/**
 * Downloading a URL failed: the server responded with an error status, or
 * (status undefined) there was no response, the cause tells why.
 */
export class DownloadFailedError extends WaveformError {
    url;
    status;
    constructor(url, status, options) {
        super('ERR_DOWNLOAD_FAILED', `the download of ${url} failed${status === undefined ? '' : ` with the status ${String(status)}`}`, options);
        this.url = url;
        this.status = status;
    }
}
/** None of the decoders can decode the format of the audio. */
export class UnsupportedFormatError extends WaveformError {
    format;
    decoders;
    constructor(format, decoders, options) {
        const formatName = format === undefined ? 'an unknown format' : `the format ${format}`;
        super('ERR_UNSUPPORTED_FORMAT', `no decoder can decode ${formatName} (tried: ${decoders.join(', ')})`, options);
        this.format = format;
        this.decoders = decoders;
    }
}
/** A decoder can not run, for example because ffmpeg is not installed. */
export class DecoderUnavailableError extends WaveformError {
    decoder;
    constructor(decoder, message, options) {
        super('ERR_DECODER_UNAVAILABLE', message, options);
        this.decoder = decoder;
    }
}
/** A decoder failed to decode the audio, for example because the file is damaged. */
export class DecodeFailedError extends WaveformError {
    decoder;
    constructor(decoder, message, options) {
        super('ERR_DECODE_FAILED', message, options);
        this.decoder = decoder;
    }
}
/** The input contains no audio. */
export class NoAudioError extends WaveformError {
    constructor(message, options) {
        super('ERR_NO_AUDIO', message, options);
    }
}
/** The audio has fewer samples than the number of peaks requested. */
export class NotEnoughSamplesError extends WaveformError {
    samples;
    peaks;
    constructor(samples, peaks, options) {
        super('ERR_NOT_ENOUGH_SAMPLES', `the audio has ${String(samples)} samples, not enough for ${String(peaks)} peaks`, options);
        this.samples = samples;
        this.peaks = peaks;
    }
}
//# sourceMappingURL=errors.js.map