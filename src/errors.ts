/** The stable code of every error this package throws: what went wrong. */
export type ErrorCode =
    'ERR_INVALID_ARGUMENT' |
    'ERR_INVALID_OPTION' |
    'ERR_INVALID_INPUT' |
    'ERR_READ_FAILED' |
    'ERR_DOWNLOAD_FAILED' |
    'ERR_UNSUPPORTED_FORMAT' |
    'ERR_DECODE_FAILED' |
    'ERR_NO_AUDIO' |
    'ERR_NOT_ENOUGH_SAMPLES' |
    'ERR_DECODER_UNAVAILABLE' |
    'ERR_DECODER_BUG' |
    'ERR_INTERNAL'

/**
 * Whose problem an error is: `input` the audio or the values given to the
 * call (tell the user, retrying fails again), `environment` something outside
 * the call like ffmpeg, the disk or the network (retry later or alert), `bug`
 * code: the calling code, a decoder plugin or this package (report it).
 */
export type ErrorFault = 'input' | 'environment' | 'bug'

/**
 * Any value as text for a message, also one String() throws on (an object
 * without a prototype). Internal, not exported by the package.
 */
export function safeString(value: unknown): string {
    try {
        return String(value)
    } catch {
        return Object.prototype.toString.call(value)
    }
}

/** The message of anything thrown: an Error's message, anything else as text. Internal, not exported by the package. */
export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : safeString(error)
}

// the same symbol in every copy of this package (the global symbol registry)
const brand = Symbol.for('waveform-data-generator.WaveformError')

/**
 * The base class of every error this package throws: `code` tells what went
 * wrong, `fault` whose problem it is.
 */
export class WaveformError extends Error {
    readonly code: ErrorCode
    readonly fault: ErrorFault

    constructor(code: ErrorCode, fault: ErrorFault, message: string, options?: ErrorOptions) {
        super(message, options)
        this.code = code
        this.fault = fault
        this.name = new.target.name
    }

    /**
     * `instanceof WaveformError` is true for the errors of every copy of this
     * package (a plugin can bring its own copy); the subclasses keep the plain
     * instanceof of their own copy. Not a type predicate, so that TypeScript
     * keeps narrowing `instanceof` of a subclass to the subclass.
     */
    static [Symbol.hasInstance](value: unknown): boolean {
        if (this !== WaveformError) {
            return Function.prototype[Symbol.hasInstance].call(this, value)
        }
        return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[brand] === true
    }
}

Object.defineProperty(WaveformError.prototype, brand, { value: true })

/** An argument has the wrong type or shape: a bug of the calling code. `argument` names it. */
export class InvalidArgumentError extends WaveformError {
    readonly argument: string

    constructor(argument: string, message: string, options?: ErrorOptions) {
        super('ERR_INVALID_ARGUMENT', 'bug', message, options)
        this.argument = argument
    }
}

/** An option has an invalid value. `option` names it. */
export class InvalidOptionError extends WaveformError {
    readonly option: string

    constructor(option: string, message: string, options?: ErrorOptions) {
        super('ERR_INVALID_OPTION', 'input', message, options)
        this.option = option
    }
}

/**
 * The input names something that is not there or can not be used: a file
 * that does not exist, a path that is no file, a URL protocol that is not
 * supported.
 */
export class InvalidInputError extends WaveformError {
    constructor(message: string, options?: ErrorOptions) {
        super('ERR_INVALID_INPUT', 'input', message, options)
    }
}

/** Reading the input failed: a file that can not be read, a stream that fails. The cause tells why. */
export class ReadFailedError extends WaveformError {
    constructor(message: string, options?: ErrorOptions) {
        super('ERR_READ_FAILED', 'environment', message, options)
    }
}

/**
 * Downloading a URL failed: the server responded with an error status, or
 * (status undefined) there was no response, the cause tells why. A 4xx status
 * (except 408 and 429) is the input's fault, a wrong URL; anything else the
 * environment's.
 */
export class DownloadFailedError extends WaveformError {
    readonly url: string
    readonly status: number | undefined

    constructor(url: string, status: number | undefined, options?: ErrorOptions) {
        const wrongUrl = status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429
        super('ERR_DOWNLOAD_FAILED', wrongUrl ? 'input' : 'environment', `the download of ${url} failed${status === undefined ? '' : ` with the status ${String(status)}`}`, options)
        this.url = url
        this.status = status
    }
}

/** None of the decoders can decode the format of the audio. */
export class UnsupportedFormatError extends WaveformError {
    readonly format: string | undefined
    readonly decoders: readonly string[]

    constructor(format: string | undefined, decoders: readonly string[], options?: ErrorOptions) {
        const formatName = format === undefined ? 'an unknown format' : `the format ${format}`
        super('ERR_UNSUPPORTED_FORMAT', 'input', `no decoder can decode ${formatName} (tried: ${decoders.join(', ')})`, options)
        this.format = format
        this.decoders = decoders
    }
}

/** The audio data is damaged or not valid, the decoder can not decode it. */
export class DecodeFailedError extends WaveformError {
    readonly decoder: string

    constructor(decoder: string, message: string, options?: ErrorOptions) {
        super('ERR_DECODE_FAILED', 'input', message, options)
        this.decoder = decoder
    }
}

/** The input contains no audio. */
export class NoAudioError extends WaveformError {
    constructor(message: string, options?: ErrorOptions) {
        super('ERR_NO_AUDIO', 'input', message, options)
    }
}

/** The audio has fewer samples than the number of peaks requested. */
export class NotEnoughSamplesError extends WaveformError {
    readonly samples: number
    readonly peaks: number

    constructor(samples: number, peaks: number, options?: ErrorOptions) {
        super('ERR_NOT_ENOUGH_SAMPLES', 'input', `the audio has ${String(samples)} samples, not enough for ${String(peaks)} peaks`, options)
        this.samples = samples
        this.peaks = peaks
    }
}

/**
 * A decoder can not do its work: ffmpeg is missing or can not start, was
 * stopped by a signal, gives output that is not audio, or its temporary file
 * can not be written.
 */
export class DecoderUnavailableError extends WaveformError {
    readonly decoder: string

    constructor(decoder: string, message: string, options?: ErrorOptions) {
        super('ERR_DECODER_UNAVAILABLE', 'environment', message, options)
        this.decoder = decoder
    }
}

/**
 * A decoder broke the plugin contract: it threw an error that is not one of
 * this package, or gave decoded audio of the wrong shape. The cause has the
 * original error.
 */
export class DecoderBugError extends WaveformError {
    readonly decoder: string

    constructor(decoder: string, message: string, options?: ErrorOptions) {
        super('ERR_DECODER_BUG', 'bug', message, options)
        this.decoder = decoder
    }
}

/** An unexpected error of this package itself, please report it. The cause has the original error. */
export class InternalError extends WaveformError {
    constructor(message: string, options?: ErrorOptions) {
        super('ERR_INTERNAL', 'bug', message, options)
    }
}
