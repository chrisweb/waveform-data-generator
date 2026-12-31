/**
 * Any value as text for a message, also one String() throws on (an object
 * without a prototype). Internal, not exported by the package.
 */
export function safeString(value) {
    try {
        return String(value);
    }
    catch {
        return Object.prototype.toString.call(value);
    }
}
/** The message of anything thrown: an Error's message, anything else as text. Internal, not exported by the package. */
export function errorMessage(error) {
    return error instanceof Error ? error.message : safeString(error);
}
// the same symbol in every copy of this package (the global symbol registry)
const brand = Symbol.for('waveform-data-generator.WaveformError');
/**
 * The base class of every error this package throws: `code` tells what went
 * wrong, `fault` whose problem it is.
 */
export class WaveformError extends Error {
    code;
    fault;
    constructor(code, fault, message, options) {
        super(message, options);
        this.code = code;
        this.fault = fault;
        this.name = new.target.name;
    }
    /**
     * `instanceof WaveformError` is true for the errors of every copy of this
     * package (a plugin can bring its own copy); the subclasses keep the plain
     * instanceof of their own copy. Not a type predicate, so that TypeScript
     * keeps narrowing `instanceof` of a subclass to the subclass.
     */
    static [Symbol.hasInstance](value) {
        if (this !== WaveformError) {
            return Function.prototype[Symbol.hasInstance].call(this, value);
        }
        return typeof value === 'object' && value !== null && value[brand] === true;
    }
}
Object.defineProperty(WaveformError.prototype, brand, { value: true });
/** An argument has the wrong type or shape: a bug of the calling code. `argument` names it. */
export class InvalidArgumentError extends WaveformError {
    argument;
    constructor(argument, message, options) {
        super('ERR_INVALID_ARGUMENT', 'bug', message, options);
        this.argument = argument;
    }
}
/** An option has an invalid value. `option` names it. */
export class InvalidOptionError extends WaveformError {
    option;
    constructor(option, message, options) {
        super('ERR_INVALID_OPTION', 'input', message, options);
        this.option = option;
    }
}
/**
 * The input names something that is not there or can not be used: a file
 * that does not exist, a path that is no file, a URL protocol that is not
 * supported.
 */
export class InvalidInputError extends WaveformError {
    constructor(message, options) {
        super('ERR_INVALID_INPUT', 'input', message, options);
    }
}
/** Reading the input failed: a file that can not be read, a stream that fails. The cause tells why. */
export class ReadFailedError extends WaveformError {
    constructor(message, options) {
        super('ERR_READ_FAILED', 'environment', message, options);
    }
}
/**
 * Downloading a URL failed: the server responded with an error status, or
 * (status undefined) there was no response, the cause tells why. A 4xx status
 * (except 408 and 429) is the input's fault, a wrong URL; anything else the
 * environment's.
 */
export class DownloadFailedError extends WaveformError {
    url;
    status;
    constructor(url, status, options) {
        const wrongUrl = status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
        super('ERR_DOWNLOAD_FAILED', wrongUrl ? 'input' : 'environment', `the download of ${url} failed${status === undefined ? '' : ` with the status ${String(status)}`}`, options);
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
        super('ERR_UNSUPPORTED_FORMAT', 'input', `no decoder can decode ${formatName} (tried: ${decoders.join(', ')})`, options);
        this.format = format;
        this.decoders = decoders;
    }
}
/** The audio data is damaged or not valid, the decoder can not decode it. */
export class DecodeFailedError extends WaveformError {
    decoder;
    constructor(decoder, message, options) {
        super('ERR_DECODE_FAILED', 'input', message, options);
        this.decoder = decoder;
    }
}
/** The input contains no audio. */
export class NoAudioError extends WaveformError {
    constructor(message, options) {
        super('ERR_NO_AUDIO', 'input', message, options);
    }
}
/** The audio has fewer samples than the number of peaks requested. */
export class NotEnoughSamplesError extends WaveformError {
    samples;
    peaks;
    constructor(samples, peaks, options) {
        super('ERR_NOT_ENOUGH_SAMPLES', 'input', `the audio has ${String(samples)} samples, not enough for ${String(peaks)} peaks`, options);
        this.samples = samples;
        this.peaks = peaks;
    }
}
/**
 * A decoder can not do its work: ffmpeg is missing or can not start, was
 * stopped by a signal, gives output that is not audio, or its temporary file
 * can not be written.
 */
export class DecoderUnavailableError extends WaveformError {
    decoder;
    constructor(decoder, message, options) {
        super('ERR_DECODER_UNAVAILABLE', 'environment', message, options);
        this.decoder = decoder;
    }
}
/**
 * A decoder broke the plugin contract: it threw an error that is not one of
 * this package, or gave decoded audio of the wrong shape. The cause has the
 * original error.
 */
export class DecoderBugError extends WaveformError {
    decoder;
    constructor(decoder, message, options) {
        super('ERR_DECODER_BUG', 'bug', message, options);
        this.decoder = decoder;
    }
}
/** An unexpected error of this package itself, please report it. The cause has the original error. */
export class InternalError extends WaveformError {
    constructor(message, options) {
        super('ERR_INTERNAL', 'bug', message, options);
    }
}
//# sourceMappingURL=errors.js.map