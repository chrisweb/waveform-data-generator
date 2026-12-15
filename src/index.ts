export {
    DecodeFailedError,
    DecoderUnavailableError,
    DownloadFailedError,
    InvalidInputError,
    InvalidOptionError,
    NoAudioError,
    NotEnoughSamplesError,
    UnsupportedFormatError,
    WaveformError,
} from './errors.js'
export type { ErrorCode } from './errors.js'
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
