import assert from 'node:assert/strict'
import test from 'node:test'
import {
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
} from '../src/index.js'

await test('errors: every error has its code, its fault and its name', () => {
    const errors = [
        new InvalidArgumentError('input', 'm'),
        new InvalidOptionError('peaks', 'm'),
        new InvalidInputError('m'),
        new ReadFailedError('m'),
        new DownloadFailedError('https://x/a.mp3', 404),
        new UnsupportedFormatError('ogg', ['builtin']),
        new DecodeFailedError('ffmpeg', 'm'),
        new NoAudioError('m'),
        new NotEnoughSamplesError(3, 5),
        new DecoderUnavailableError('ffmpeg', 'm'),
        new DecoderBugError('plugin', 'm'),
        new InternalError('m'),
    ]
    assert.deepEqual(errors.map(error => [error.code, error.fault]), [
        ['ERR_INVALID_ARGUMENT', 'bug'],
        ['ERR_INVALID_OPTION', 'input'],
        ['ERR_INVALID_INPUT', 'input'],
        ['ERR_READ_FAILED', 'environment'],
        ['ERR_DOWNLOAD_FAILED', 'input'],
        ['ERR_UNSUPPORTED_FORMAT', 'input'],
        ['ERR_DECODE_FAILED', 'input'],
        ['ERR_NO_AUDIO', 'input'],
        ['ERR_NOT_ENOUGH_SAMPLES', 'input'],
        ['ERR_DECODER_UNAVAILABLE', 'environment'],
        ['ERR_DECODER_BUG', 'bug'],
        ['ERR_INTERNAL', 'bug'],
    ])
    for (const error of errors) {
        assert.ok(error instanceof WaveformError)
        assert.ok(error instanceof Error)
        assert.equal(error.name, error.constructor.name)
    }
})

await test('errors: a download is the input\'s fault for 4xx, except 408 and 429', () => {
    for (const status of [400, 403, 404]) {
        assert.equal(new DownloadFailedError('https://x/a.mp3', status).fault, 'input', String(status))
    }
    for (const status of [408, 429, 500, 503, 302, undefined]) {
        assert.equal(new DownloadFailedError('https://x/a.mp3', status).fault, 'environment', String(status))
    }
})

await test('errors: code and fault survive JSON', () => {
    const parsed = JSON.parse(JSON.stringify(new DecodeFailedError('builtin', 'm'))) as Record<string, unknown>
    assert.equal(parsed.code, 'ERR_DECODE_FAILED')
    assert.equal(parsed.fault, 'input')
    assert.equal(parsed.decoder, 'builtin')
})

await test('errors: instanceof WaveformError recognizes the errors of another copy of the package', async () => {
    // a second module instance, like the copy a plugin can bring along
    const copy = await import(new URL('../src/errors.js?copy', import.meta.url).href) as typeof import('../src/errors.js')
    assert.notEqual(copy.WaveformError, WaveformError)
    const fromCopy = new copy.DecodeFailedError('x', 'm')
    assert.ok(fromCopy instanceof WaveformError)
    assert.ok(fromCopy instanceof copy.DecodeFailedError)
    // the subclasses check their own copy
    assert.ok(!(fromCopy instanceof DecodeFailedError))
    assert.ok(new DecodeFailedError('x', 'm') instanceof copy.WaveformError)
    // only errors of this package
    assert.ok(!(new Error('m') instanceof WaveformError))
    assert.ok(!({ code: 'ERR_NO_AUDIO', fault: 'input' } as unknown instanceof WaveformError))
    assert.ok(!(null as unknown instanceof WaveformError))
    assert.ok(!(new DecodeFailedError('x', 'm') instanceof NoAudioError))
})

await test('errors: keep their details and their cause', () => {
    const cause = new Error('the reason')

    const argument = new InvalidArgumentError('decoder', 'decoder has to be a decoder plugin', { cause })
    assert.equal(argument.argument, 'decoder')
    assert.equal(argument.message, 'decoder has to be a decoder plugin')
    assert.equal(argument.cause, cause)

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

    const bug = new DecoderBugError('plugin', 'the plugin decoder failed: boom', { cause })
    assert.equal(bug.decoder, 'plugin')
    assert.equal(bug.cause, cause)

    const notEnough = new NotEnoughSamplesError(3, 5)
    assert.equal(notEnough.samples, 3)
    assert.equal(notEnough.peaks, 5)
    assert.equal(notEnough.message, 'the audio has 3 samples, not enough for 5 peaks')

    assert.equal(new InvalidInputError('the file does not exist', { cause }).cause, cause)
    assert.equal(new ReadFailedError('reading the input failed', { cause }).cause, cause)
    assert.equal(new InternalError('an unexpected error', { cause }).cause, cause)
    assert.equal(new NoAudioError('the audio is empty').message, 'the audio is empty')
})
