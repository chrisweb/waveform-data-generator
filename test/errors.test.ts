import assert from 'node:assert/strict'
import test from 'node:test'
import {
    DecodeFailedError,
    DecoderUnavailableError,
    DownloadFailedError,
    InvalidInputError,
    InvalidOptionError,
    NoAudioError,
    NotEnoughSamplesError,
    UnsupportedFormatError,
    WaveformError,
} from '../src/index.js'

await test('errors: every error is a WaveformError with its code and name', () => {
    const errors = [
        new InvalidOptionError('peaks', 'm'),
        new InvalidInputError('m'),
        new DownloadFailedError('https://x/a.mp3', 404),
        new UnsupportedFormatError('ogg', ['builtin']),
        new DecoderUnavailableError('ffmpeg', 'm'),
        new DecodeFailedError('ffmpeg', 'm'),
        new NoAudioError('m'),
        new NotEnoughSamplesError(3, 5),
    ]
    assert.deepEqual(errors.map(error => error.code), [
        'ERR_INVALID_OPTION',
        'ERR_INVALID_INPUT',
        'ERR_DOWNLOAD_FAILED',
        'ERR_UNSUPPORTED_FORMAT',
        'ERR_DECODER_UNAVAILABLE',
        'ERR_DECODE_FAILED',
        'ERR_NO_AUDIO',
        'ERR_NOT_ENOUGH_SAMPLES',
    ])
    for (const error of errors) {
        assert.ok(error instanceof WaveformError)
        assert.ok(error instanceof Error)
        assert.equal(error.name, error.constructor.name)
    }
})

await test('errors: keep their details and their cause', () => {
    const cause = new Error('the reason')

    const option = new InvalidOptionError('peaks', 'peaks has to be a positive integer', { cause })
    assert.equal(option.option, 'peaks')
    assert.equal(option.message, 'peaks has to be a positive integer')
    assert.equal(option.cause, cause)

    const download = new DownloadFailedError('https://x/a.mp3', 404)
    assert.equal(download.url, 'https://x/a.mp3')
    assert.equal(download.status, 404)
    assert.equal(download.message, 'the download of https://x/a.mp3 failed with the status 404')

    const unsupported = new UnsupportedFormatError('ogg', ['builtin'])
    assert.equal(unsupported.format, 'ogg')
    assert.deepEqual(unsupported.decoders, ['builtin'])
    assert.equal(unsupported.message, 'no decoder can decode the format ogg (tried: builtin)')
    assert.equal(new UnsupportedFormatError(undefined, ['a', 'b']).message, 'no decoder can decode an unknown format (tried: a, b)')

    const unavailable = new DecoderUnavailableError('ffmpeg', 'ffmpeg was not found', { cause })
    assert.equal(unavailable.decoder, 'ffmpeg')
    assert.equal(unavailable.cause, cause)

    const failed = new DecodeFailedError('builtin', 'the wav header is invalid', { cause })
    assert.equal(failed.decoder, 'builtin')
    assert.equal(failed.message, 'the wav header is invalid')
    assert.equal(failed.cause, cause)

    const notEnough = new NotEnoughSamplesError(3, 5)
    assert.equal(notEnough.samples, 3)
    assert.equal(notEnough.peaks, 5)
    assert.equal(notEnough.message, 'the audio has 3 samples, not enough for 5 peaks')

    assert.equal(new InvalidInputError('the file does not exist', { cause }).cause, cause)
    assert.equal(new NoAudioError('the audio is empty').message, 'the audio is empty')
})
