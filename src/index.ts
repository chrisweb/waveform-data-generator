export {
    DecodeFailedError,
    DecoderBugError,
    DecoderUnavailableError,
    DownloadFailedError,
    InternalError,
    InvalidArgumentError,
    InvalidInputError,
    InvalidOptionError,
    NoAudioError,
    NotEnoughSamplesError,
    ReadFailedError,
    UnsupportedFormatError,
    WaveformError,
} from './errors.js'
export type { ErrorCode, ErrorFault } from './errors.js'
export { generatePeaks } from './generate.js'
export { computePeaks } from './peaks.js'
export type {
    AudioFormat,
    AudioInput,
    ChannelMode,
    DecodedAudio,
    DecodedChunk,
    DecodeOptions,
    DecoderPlugin,
    EncodedAudio,
    GeneratePeaksOptions,
    MixedPeaksResult,
    PeaksMethod,
    PeaksOptions,
    PeaksResult,
    SeparatePeaksResult,
} from './types.js'
