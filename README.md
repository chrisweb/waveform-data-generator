[![npm beta version](https://img.shields.io/npm/v/waveform-data-generator/beta)](https://www.npmjs.com/package/waveform-data-generator)
[![CI](https://github.com/chrisweb/waveform-data-generator/actions/workflows/ci.yml/badge.svg?branch=beta)](https://github.com/chrisweb/waveform-data-generator/actions/workflows/ci.yml?query=branch%3Abeta)
[![Node.js version](https://img.shields.io/node/v/waveform-data-generator/beta)](https://www.npmjs.com/package/waveform-data-generator)
[![license](https://img.shields.io/github/license/chrisweb/waveform-data-generator)](LICENSE)

# waveform-data-generator

Computes the peaks of audio files: a short list of loudness values, integers from 0 to 100, that a visualizer draws as a waveform. My [waveform-visualizer](https://github.com/chrisweb/waveform-visualizer) is one.

[![The peaks of a song, drawn as a waveform](https://chrisweb.github.io/waveform-data-generator/waveform.png)](https://chrisweb.github.io/waveform-data-generator/)

The peaks of a song, computed by this package and drawn by waveform-visualizer on the [demo page](https://chrisweb.github.io/waveform-data-generator/).

- **Server-side only**: it runs in Node.js 20 and newer (command line tools, servers, serverless functions like the ones of Vercel), not in browsers.
- **Two ways to decode audio**: with [ffmpeg](https://ffmpeg.org/), for every format ffmpeg reads, or in-process without any program to install, for WAV and MP3.
- **Streaming**: the audio gets processed chunk by chunk. The memory needed does not grow with the length of the track.
- **A library and a command line tool**, with TypeScript types.

## Quick start

```shell
npm install waveform-data-generator
```

```js
import { generatePeaks } from 'waveform-data-generator'
import { builtinDecoder } from 'waveform-data-generator/builtin'

const result = await generatePeaks('song.mp3', { decoder: builtinDecoder() })

console.log(result.peaks) // [36, 43, 15, ...] 200 integers from 0 to 100
```

Or on the command line: `npx waveform-data-generator song.mp3`. The [demo page](https://chrisweb.github.io/waveform-data-generator/) shows the peaks of a song for every setting, and the code that computes them.

It is an ES module. CommonJS code can `require()` it in Node.js 20.19 and newer. The builtin decoder of the example needs nothing else. The ffmpeg decoder needs [ffmpeg](https://ffmpeg.org/download.html): `ffmpeg` has to be in the PATH, or its path gets passed as `ffmpegPath`.

## Contents

- [Usage](#usage): the inputs, the options, the result, the TypeScript types, the decoders, audio that is already decoded
- [Command line](#command-line)
- [Errors](#errors)
- [Decoder plugins](#decoder-plugins)
- [Example server](#example-server)
- [Related projects](#related-projects)
- [Known limitations](#known-limitations)
- [Changes since 2.0.0-beta.1](#changes-since-200-beta1)
- [Migrating from version 1](#migrating-from-version-1)
- [Development](#development)

## Usage

The quick start decodes with the builtin decoder, in-process, for WAV and MP3. With ffmpeg, for any format ffmpeg reads:

```js
import { generatePeaks } from 'waveform-data-generator'
import { ffmpegDecoder } from 'waveform-data-generator/ffmpeg'

const result = await generatePeaks('song.flac', { decoder: ffmpegDecoder(), peaks: 400 })
```

With both: `decoder` also takes a list. The first decoder that can decode the format of the audio gets used, here the builtin decoder for WAV and MP3 and ffmpeg for everything else:

```js
const result = await generatePeaks(audio, { decoder: [builtinDecoder(), ffmpegDecoder()] })
```

The format gets recognized by the content of the file (behind an ID3 tag, when there is one), never by its extension.

To give up after a while, pass an `AbortSignal`. The promise then rejects with the reason of the signal, and the reading, the download and the decoding stop:

```js
const result = await generatePeaks(audio, { decoder: builtinDecoder(), signal: AbortSignal.timeout(30_000) })
```

### Inputs

| Input | Example |
| --- | --- |
| a file path | `'songs/song.mp3'` |
| a URL, downloaded with `fetch` | `new URL('https://example.com/song.mp3')` |
| the bytes of the file | a `Uint8Array` (a `Buffer` too) or an `ArrayBuffer` |
| a `Blob` | `new Blob([bytes])` |
| a stream of bytes | a web `ReadableStream`, a Node.js stream (like the request of an HTTP server), or any async iterable of `Uint8Array` |

A string is always a file path. To download a URL, pass a `URL` object.

### Options

| Option | Default | |
| --- | --- | --- |
| `decoder` | required | a decoder plugin, or a list of decoder plugins |
| `peaks` | `200` | the number of peaks |
| `method` | `'average'` | how the loudness of a peak gets measured: `'average'` (the mean of the absolute sample values) or `'rms'` (the root mean square) |
| `channels` | `'mix'` | `'mix'` averages the channels sample by sample, `'separate'` gives one list of peaks per channel |
| `signal` | | an `AbortSignal` that stops reading, downloading and decoding |

Every peak covers the same number of samples. The samples after the last whole peak are dropped. The peaks are relative to the loudest peak of the track (of all its channels), which is 100. A silent track gives zeros.

### Result

```js
{
    channels: 'mix',       // or 'separate'
    peaks: [36, 43, 15],   // with separate channels: one list per channel, [[...], [...]]
    duration: 272.9,       // seconds
    sampleRate: 44100,     // of the decoded audio
    channelCount: 2,       // of the audio
}
```

### TypeScript

The types come with the package. The result of `generatePeaks` is a `MixedPeaksResult` with `channels: 'mix'` (the default) and a `SeparatePeaksResult` with `channels: 'separate'`. The other types: `AudioInput`, `AudioFormat`, `GeneratePeaksOptions`, `PeaksOptions`, `PeaksMethod`, `ChannelMode`, `PeaksResult`, `DecoderPlugin`, `EncodedAudio`, `DecodeOptions`, `DecodedChunk`, `DecodedAudio`, `ErrorCode` and `ErrorFault`.

### Decoders

**`builtinDecoder()`** from `waveform-data-generator/builtin` decodes WAV (with [@audio/decode-wav](https://www.npmjs.com/package/@audio/decode-wav)) and MP3 (with [mpg123-decoder](https://www.npmjs.com/package/mpg123-decoder), WebAssembly) in-process, chunk by chunk. It needs no program, which makes it the decoder for serverless functions. MP3 data that is damaged beyond use (more frames that can not be decoded than frames that can) is an `ERR_DECODE_FAILED`, not invented peaks.

**`ffmpegDecoder(options)`** from `waveform-data-generator/ffmpeg` decodes every format ffmpeg reads, also chunk by chunk. Its options:

| Option | Default | |
| --- | --- | --- |
| `ffmpegPath` | `'ffmpeg'` | the path of the ffmpeg program |
| `sampleRate` | | resample the audio first: a lower sample rate decodes long files faster |

ffmpeg reads files itself and gets every other input through a pipe.

### Audio that is already decoded

`computePeaks` computes the peaks of decoded audio, synchronously. It takes one `Float32Array` of samples (from -1 to 1) per channel:

```js
import { computePeaks } from 'waveform-data-generator'

const result = computePeaks({ channelData: [left, right], sampleRate: 44100 }, { peaks: 100 })
```

## Command line

```shell
npx waveform-data-generator song.mp3 --peaks 10
```

The output, here for the [demo song](#demo-song):

```json
{"peaks":[57,97,92,94,95,99,92,98,100,95],"duration":272.9077551020408,"sampleRate":44100,"channelCount":2}
```

With `--format text`, the peaks are separated by commas, one line per channel:

```shell
npx waveform-data-generator song.mp3 --peaks 10 --channels separate --format text
```

```text
61,91,89,91,92,98,86,95,98,94
60,92,90,94,90,100,87,96,100,95
```

```text
usage: waveform-data-generator <file | URL | -> [--peaks <n>] [--method average|rms] [--channels mix|separate] [--decoder ffmpeg|builtin|auto] [--sample-rate <hz>] [--format json|text] [--plugin <package>]

Computes the peaks of an audio file: integers from 0 to 100, relative to the
loudest peak. Runs server-side only (Node.js).

  <file | URL | ->        a file path, an http(s) URL, or - to read stdin
  --peaks <n>             the number of peaks (default 200)
  --method <name>         average (default) or rms
  --channels <mode>       mix (default) or separate: one list per channel
  --decoder <name>        ffmpeg (default), builtin (wav and mp3, no ffmpeg
                          needed) or auto (builtin for wav and mp3, ffmpeg
                          for the other formats and for every format with
                          --sample-rate)
  --sample-rate <hz>      resample first (ffmpeg only)
  --format <name>         json (default) or text: the peaks, comma separated
  --plugin <package>      a decoder plugin, tried before the other decoders
  --help                  this help
  --version               the version

Exit codes: 0 success, 1 the input (a missing, damaged or unsupported file),
2 invalid usage, 3 the environment (ffmpeg, permissions, the network: fixing
the setup or retrying may help), 4 a bug (in a plugin or in
waveform-data-generator).
```

The peaks go to stdout. When something fails, the code and the message of the error go to stderr.

The 7 positional parameters of version 1 (`node cli ./downloads 868276 ogg 200 local json false`) still work for local files, with a deprecation warning.

## Errors

Every error is a `WaveformError`. Its `code` says what went wrong, its `fault` whose problem it is:

- `input`: the audio, or the values given to the call. Tell the user what is wrong. The same input fails again.
- `environment`: something outside the call, like ffmpeg, the permissions of a file, the disk, the network, or the server of a download. Try again later, or alert whoever runs it.
- `bug`: code. The calling code passed something of the wrong type, a decoder plugin broke its contract, or this package has a bug. Report it. Trying again does not help.

| Code | Class | Fault | When |
| --- | --- | --- | --- |
| `ERR_INVALID_ARGUMENT` | `InvalidArgumentError` | bug | an argument of the wrong type: the input, `decoder`, `signal`, or the audio given to `computePeaks`; `argument` names it |
| `ERR_INVALID_OPTION` | `InvalidOptionError` | input | an option with an invalid value, `option` names it |
| `ERR_INVALID_INPUT` | `InvalidInputError` | input | a file that does not exist, a path that is no file or no valid path, a URL that names no file or has another protocol than `file:`, `http:` or `https:` |
| `ERR_READ_FAILED` | `ReadFailedError` | environment | a file that can not be read (the message says why, for example `EACCES`), a stream that fails |
| `ERR_DOWNLOAD_FAILED` | `DownloadFailedError` | input for a 4xx status, except 408 and 429; else environment | a download that failed, see `url`, and `status` (undefined when there was no response) |
| `ERR_UNSUPPORTED_FORMAT` | `UnsupportedFormatError` | input | a format none of the decoders can decode, see `format` and `decoders` |
| `ERR_DECODE_FAILED` | `DecodeFailedError` | input | damaged or invalid audio data, `decoder` names the decoder; with ffmpeg, the message has its explanation |
| `ERR_NO_AUDIO` | `NoAudioError` | input | an empty input, no samples, or no audio stream (an image, a video without sound) |
| `ERR_NOT_ENOUGH_SAMPLES` | `NotEnoughSamplesError` | input | fewer samples than peaks |
| `ERR_DECODER_UNAVAILABLE` | `DecoderUnavailableError` | environment | a decoder that can not do its work: ffmpeg is missing, was stopped by a signal, is no ffmpeg, or its temporary file can not be written |
| `ERR_DECODER_BUG` | `DecoderBugError` | bug | a decoder that broke the [plugin contract](#decoder-plugins) |
| `ERR_INTERNAL` | `InternalError` | bug | a bug of this package, please [report it](https://github.com/chrisweb/waveform-data-generator/issues) |

When another error caused the error, `cause` has it.

```js
import { generatePeaks, WaveformError } from 'waveform-data-generator'

try {
    await generatePeaks('song.mp3', { decoder })
} catch (error) {
    if (!(error instanceof WaveformError)) {
        // an abort: the reason of the AbortSignal
        throw error
    }
    switch (error.fault) {
        case 'input':
            // tell the user, error.message says what is wrong
            break
        case 'environment':
            // try again later, or alert whoever runs it
            break
        case 'bug':
            // report it, with error.cause
            break
    }
}
```

`instanceof WaveformError` recognizes the errors of every copy of this package, also those of a plugin that brings its own copy. Tell them apart by `code` and `fault`: the `instanceof` of a subclass only recognizes the errors of its own copy. `code` and `fault` are plain fields, they stay when an error gets turned into JSON.

## Decoder plugins

A decoder is a plain object, so other decoders can be added without changing this package:

```js
/** @type {import('waveform-data-generator').DecoderPlugin} */
const myDecoder = {
    name: 'my-decoder',
    // the format recognized by the first bytes ('wav', 'rf64', 'mp3', 'ogg', 'flac', 'mp4', 'webm'), undefined when unknown
    canDecode: format => format === 'ogg',
    // the encoded audio in (input.bytes, and input.path for files), decoded audio out, chunk by chunk
    decode: async function* (input, options) {
        for await (const bytes of input.bytes) {
            options.signal?.throwIfAborted()
            yield { channelData: [/* a Float32Array per channel */], sampleRate: 44100 }
        }
    },
}

await generatePeaks('song.ogg', { decoder: [myDecoder, ffmpegDecoder()] })
```

A plugin states the cause of a problem by throwing the error of this package that names it. For example a `DecodeFailedError` for damaged data, a `NoAudioError`, an `UnsupportedFormatError` when it finds out only while decoding that it can not handle the audio, or a `DecoderUnavailableError` when it can not run (a missing program, a service that is down). These errors reach the caller unchanged, with their fault. Anything else a plugin throws is reported as a `DecoderBugError`, and so is decoded audio of the wrong shape. A plugin package declares `waveform-data-generator` as a peer dependency, so that the app and the plugin share one copy of it.

The command line loads plugins with `--plugin <package>`. The default export of the package is a decoder plugin, or a function that returns one. The plugin gets found from the current directory:

- a package with `exports`, or a file of it like `some-package/decoder`, the way `import` finds it, with the conditions `import`, `node` and `default`
- any other package, a file (also without extension) or a directory, the way `require.resolve` finds it

## Example server

[examples/server](examples/server) is an HTTP server that returns the peaks of audio files. It is a standalone example of how to use the library, not a part of the npm package. It runs with Node.js 22.18 or newer, from a clone of the repository:

```shell
npm install
npm run build
cd examples/server
npm install
npm start
```

Its [README](examples/server/README.md) has the endpoints and the statuses of its errors.

## Related projects

- [waveform-visualizer](https://github.com/chrisweb/waveform-visualizer) draws the peaks of this library on a canvas, in the browser, and lets people seek in them, [demo page](https://chrisweb.github.io/waveform-visualizer/)
- [web-audio-api-player](https://github.com/chrisweb/web-audio-api-player) plays songs in the browser, tells the waveform how far they are, and goes to the position somebody clicks on, [demo page](https://chrisweb.github.io/web-audio-api-player/)

## Known limitations

- The builtin decoder decodes WAV and MP3 only. RF64 (WAV files larger than 4 GB) and every other format need ffmpeg: with a list of decoders like `[builtinDecoder(), ffmpegDecoder()]`, ffmpeg gets them.
- ffmpeg can not seek in a pipe. MP4, M4A and MOV that are no files get written to a temporary file first, which gets removed afterwards.
- When mpg123-decoder can not create its WebAssembly (out of memory), it does not report it, and the builtin decoder waits forever when it decodes an MP3. A signal like `AbortSignal.timeout()` ends that wait.
- The peaks are relative to the loudest peak of each track: the peaks of two tracks tell nothing about which one is louder.

## Changes since 2.0.0-beta.1

2.0.0-beta.2 reworked the errors (#10). Every error has a `fault`:

- new codes: `ERR_INVALID_ARGUMENT`, `ERR_READ_FAILED`, `ERR_DECODER_BUG`, `ERR_INTERNAL`
- `ERR_INVALID_INPUT` is only a file that does not exist, a path that is no file or no valid path (too long, a loop of links, a NUL character), and a URL that names no file or has an unsupported protocol. An input of the wrong type is an `ERR_INVALID_ARGUMENT`, a file that can not be read or a stream that fails an `ERR_READ_FAILED`.
- `ERR_DECODE_FAILED` is only damaged or invalid audio. ffmpeg stopped by a signal, a program that is no ffmpeg, and a temporary file that can not be written are an `ERR_DECODER_UNAVAILABLE`. Any other error a decoder plugin throws is an `ERR_DECODER_BUG`.
- a missing or invalid `decoder` and a `signal` that is no `AbortSignal` are an `InvalidArgumentError`, an empty `ffmpegPath` an `InvalidOptionError`. A missing `decoder` was an `InvalidOptionError`.
- decoded audio of the wrong shape is an `ERR_INVALID_ARGUMENT` given to `computePeaks`, and an `ERR_DECODER_BUG` from a decoder. Samples that are not numbers from a decoder are an `ERR_DECODE_FAILED`.
- an unexpected error of `computePeaks` is an `ERR_INTERNAL`, it escaped as it was
- the constructor of `WaveformError` takes the fault after the code
- the command line exits with 3 for problems of the environment and 4 for bugs, it exited with 1
- the example server answers 415 for an unsupported format and 503 for problems of the environment, and its errors have the fault

## Migrating from version 1

Version 1 was a JavaScript command line tool and server, it was never on npm. Version 2:

- is a library with a command line tool, the server became the [example server](examples/server)
- knows no providers of audio files anymore: the jamendo download is gone, pass the URL of the audio file instead
- writes no files: `serverDirectory` and the download cache are gone
- always uses the real channels and sample rate of the audio: `detectFormat` is gone, `--sample-rate` replaces `sr=`
- gives the same peaks for the same audio, within 1, with the default options
- needs Node.js 20 or newer

## Development

```shell
npm ci
npm run lint
npm test
```

`npm test` builds the library, checks the types and runs the tests with a coverage of 100%. The tests need ffmpeg. To run the tests of one area only: `npm run test-build && node --test-name-pattern="^ffmpeg:" .test-build/test/index.js`. The example server has its own tests: `npm test` in `examples/server`.

The demo page is in `examples/demo`. `npm run demo-peaks` generates its peaks with the package, `npm run test-demo` tests it in Chromium, Firefox and WebKit (`npx playwright install chromium firefox webkit` installs them).

To contribute, [CONTRIBUTING.md](CONTRIBUTING.md) explains the branches, the commit messages, the tests and what a bug report needs.

## Demo song

The demo file `demo/868276.ogg` (it contains MP3 audio despite its extension) is the song "[Hasta Abajo](https://www.jamendo.com/track/868276/hasta-abajo)" by [Kellee Maize](https://www.jamendo.com/artist/357359/kellee-maize), released under [CC BY-SA](https://creativecommons.org/licenses/by-sa/2.0/).

## License

[MIT](LICENSE)
