[![waveform-data-generator version](https://img.shields.io/github/package-json/v/chrisweb/waveform-data-generator)](https://github.com/chrisweb/waveform-data-generator)
[![waveform-data-generator license](https://img.shields.io/github/license/chrisweb/waveform-data-generator)](https://github.com/chrisweb/waveform-data-generator)

# waveform-data-generator

Computes the peaks of audio files: a short list of loudness values, integers from 0 to 100, that a visualizer draws as a waveform, for example my [waveform-visualizer](https://github.com/chrisweb/waveform-visualizer).

![waveform example image](https://raw.githubusercontent.com/chrisweb/waveform-visualizer/master/docs/images/waveform_example.png)

Waveform created with the visualizer, from peaks of the waveform data generator

- **Server-side only**: it runs in Node.js 20 and newer (CLIs, servers, serverless functions like the ones of Vercel), not in browsers
- **Two ways to decode audio**: with [ffmpeg](https://ffmpeg.org/) (every format ffmpeg reads), or in-process without any binary (WAV and MP3)
- **Streaming**: the audio gets processed chunk by chunk, the memory needed does not grow with the length of the track
- a library (TypeScript types included) and a command line tool

## Install

```shell
npm install waveform-data-generator
```

It is an ES module with TypeScript types; CommonJS code can `require()` it in Node.js 20.19 and newer.

To use the ffmpeg decoder, [install ffmpeg](https://ffmpeg.org/download.html) and make sure `ffmpeg` is in the PATH (or pass its path with `ffmpegPath`). The builtin decoder needs nothing else.

## Usage

```js
import { generatePeaks } from 'waveform-data-generator'
import { builtinDecoder } from 'waveform-data-generator/builtin'

const result = await generatePeaks('song.mp3', { decoder: builtinDecoder() })

console.log(result.peaks) // [36, 43, 15, ...] 200 integers from 0 to 100
```

With ffmpeg, for any format ffmpeg can read:

```js
import { generatePeaks } from 'waveform-data-generator'
import { ffmpegDecoder } from 'waveform-data-generator/ffmpeg'

const result = await generatePeaks('song.flac', { decoder: ffmpegDecoder(), peaks: 400 })
```

With both: `decoder` also takes a list, the first decoder that can decode the format of the audio gets used, here the builtin decoder for WAV and MP3 and ffmpeg for everything else:

```js
const result = await generatePeaks(audio, { decoder: [builtinDecoder(), ffmpegDecoder()] })
```

The format gets recognized by the content of the file (behind an ID3 tag, when there is one), never by its extension.

### Inputs

| Input | Example |
| --- | --- |
| a file path | `'songs/song.mp3'` |
| a URL, downloaded with `fetch` | `new URL('https://example.com/song.mp3')` |
| the bytes of the file | a `Uint8Array` (a `Buffer` too) or an `ArrayBuffer` |
| a `Blob` | `new Blob([bytes])` |
| a stream of bytes | a web `ReadableStream`, a Node.js stream (like the request of an HTTP server) or any async iterable of `Uint8Array` |

A string is always a file path: to download a URL, pass a `URL` object.

### Options

| Option | Default | |
| --- | --- | --- |
| `decoder` | required | a decoder plugin, or a list of decoder plugins |
| `peaks` | `200` | the number of peaks |
| `method` | `'average'` | how the loudness of a peak gets measured: `'average'` (the mean of the absolute sample values) or `'rms'` (the root mean square) |
| `channels` | `'mix'` | `'mix'` averages the channels sample by sample, `'separate'` returns one list of peaks per channel |
| `signal` | | an `AbortSignal` that stops reading, downloading and decoding, the promise then rejects with the reason of the signal |

Every peak covers the same number of samples, the samples after the last whole peak are dropped. The peaks are relative to the loudest peak (of all channels), which is 100; a silent track gives zeros.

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

### Decoders

**`builtinDecoder()`** from `waveform-data-generator/builtin` decodes WAV (with [@audio/decode-wav](https://www.npmjs.com/package/@audio/decode-wav)) and MP3 (with [mpg123-decoder](https://www.npmjs.com/package/mpg123-decoder), WebAssembly) in-process, chunk by chunk. It needs no binary, which makes it the decoder for serverless functions. MP3 data that is damaged beyond use (more frames that can not be decoded than frames that can) is an `ERR_DECODE_FAILED` instead of invented peaks. It does not decode RF64 (WAV files larger than 4 GB), with a list of decoders ffmpeg decodes them.

**`ffmpegDecoder(options)`** from `waveform-data-generator/ffmpeg` decodes every format ffmpeg reads, also chunk by chunk. Its options:

| Option | Default | |
| --- | --- | --- |
| `ffmpegPath` | `'ffmpeg'` | the ffmpeg binary |
| `sampleRate` | | resample the audio first, a lower sample rate decodes long files faster |

ffmpeg reads files itself and gets every other input through a pipe, except MP4, M4A and MOV: ffmpeg has to seek in those, which a pipe does not allow, so they get written to a temporary file first, which gets removed afterwards.

### Audio that is already decoded

`computePeaks` computes the peaks of decoded audio synchronously, it takes one `Float32Array` of samples (from -1 to 1) per channel:

```js
import { computePeaks } from 'waveform-data-generator'

const result = computePeaks({ channelData: [left, right], sampleRate: 44100 }, { peaks: 100 })
```

### Errors

Every error is a `WaveformError` with a `code`, what went wrong, and a `fault`, whose problem it is:

- `input`: the audio, or the values given to the call. Tell the user what is wrong; the same input fails again.
- `environment`: something outside the call: ffmpeg is missing or was stopped, a file can not be read, the disk, the network, the server of a download. Try again later, or alert whoever runs it.
- `bug`: code: the calling code passed something of the wrong type, a decoder plugin broke its contract, or a bug in this package. Report it; trying again does not help.

| Code | Class | Fault | When |
| --- | --- | --- | --- |
| `ERR_INVALID_ARGUMENT` | `InvalidArgumentError` | bug | an argument has the wrong type: the input is no path, URL, bytes, Blob or stream, a stream gives something other than bytes, `decoder` is missing or no decoder plugin, `signal` is no `AbortSignal`, the decoded audio given to `computePeaks` is malformed; `argument` names it |
| `ERR_INVALID_OPTION` | `InvalidOptionError` | input | an option has an invalid value, `option` names it |
| `ERR_INVALID_INPUT` | `InvalidInputError` | input | a file that does not exist, a path that is no file or can not name one (too long, a loop of links, a NUL character), a `file:` URL that names no file path, a URL protocol other than `file:`, `http:` and `https:` |
| `ERR_READ_FAILED` | `ReadFailedError` | environment | reading the input failed: a file that can not be read (the message says why, for example `EACCES`), a stream that fails; see `cause` |
| `ERR_DOWNLOAD_FAILED` | `DownloadFailedError` | input for a 4xx status except 408 and 429, else environment | the download of a URL failed, see `url`; `status` is the error status of the server, or undefined when there was no response (the network, see `cause`) |
| `ERR_UNSUPPORTED_FORMAT` | `UnsupportedFormatError` | input | none of the decoders can decode the format, see `format` and `decoders` |
| `ERR_DECODE_FAILED` | `DecodeFailedError` | input | the audio data is damaged or not valid, `decoder` names the decoder; the message includes the explanation of ffmpeg |
| `ERR_NO_AUDIO` | `NoAudioError` | input | the input is empty, has no samples, or has no audio stream (an image, a video without sound) |
| `ERR_NOT_ENOUGH_SAMPLES` | `NotEnoughSamplesError` | input | the audio has fewer samples than the number of peaks requested |
| `ERR_DECODER_UNAVAILABLE` | `DecoderUnavailableError` | environment | a decoder can not do its work: ffmpeg is missing or can not start, was stopped by a signal, gives output that is no audio (`ffmpegPath` is not ffmpeg), or the temporary file of an MP4 can not be written |
| `ERR_DECODER_BUG` | `DecoderBugError` | bug | a decoder broke the plugin contract: it threw an error that is not one of this package, or gave decoded audio of the wrong shape; see `cause` |
| `ERR_INTERNAL` | `InternalError` | bug | an unexpected error of this package, please [report it](https://github.com/chrisweb/waveform-data-generator/issues); see `cause` |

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

`instanceof WaveformError` recognizes the errors of every copy of this package, also those of a plugin that brings its own copy: tell them apart by `code` and `fault`, the `instanceof` of a subclass only recognizes the errors of its own copy. After an abort, `generatePeaks` rejects with the reason of the signal, not with a `WaveformError`. The `code` and the `fault` are plain fields, they stay when an error gets turned into JSON.

## Command line

```shell
npx waveform-data-generator song.mp3
```

```
waveform-data-generator <file | URL | -> [options]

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
  --help                  the help
  --version               the version
```

The output goes to stdout: JSON (`{"peaks":[...],"duration":272.9,"sampleRate":44100,"channelCount":2}`), or with `--format text` the peaks separated by commas, one line per channel. The exit code is 0 on success, 1 for a problem of the input (a missing, damaged or unsupported file), 2 for invalid usage, 3 for a problem of the environment (ffmpeg, permissions, the network: fixing the setup or retrying may help) and 4 for a bug (in a plugin or in waveform-data-generator); the error code and message go to stderr.

The 7 positional parameters of version 1 (`node cli ./downloads 868276 ogg 200 local json false`) still work for local files, with a deprecation warning.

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

A plugin states the cause of a problem by throwing the error of this package that names it, for example `DecodeFailedError` for damaged data, `NoAudioError`, `UnsupportedFormatError` when it finds out only while decoding that it can not handle the audio, or `DecoderUnavailableError` when it can not run (a missing binary, a service that is down). These reach the caller unchanged, with their fault. Anything else a plugin throws is reported as a `DecoderBugError`, and so is decoded audio of the wrong shape. A plugin package declares `waveform-data-generator` as a peer dependency, so that the app and the plugin share one copy of it.

The command line loads plugins with `--plugin <package>`: the default export of the package has to be a decoder plugin, or a function that returns one. It gets found from the current directory: a package with `exports` (or a file of it, like `some-package/decoder`) the way `import` finds it, with the conditions `import`, `node` and `default`; any other package, a file (also without extension) or a directory the way `require.resolve` finds it.

## Example server

[examples/server](examples/server) is an HTTP server that returns the peaks of audio files, a standalone example of how to use the library, it is not part of the npm package.

## Changes since 2.0.0-beta.1

2.0.0-beta.2 reworked the errors (#10), every error has a `fault`:

- new codes: `ERR_INVALID_ARGUMENT`, `ERR_READ_FAILED`, `ERR_DECODER_BUG`, `ERR_INTERNAL`
- `ERR_INVALID_INPUT` is only a missing file, a path that is no file, or an unsupported URL protocol: an input of the wrong type is an `ERR_INVALID_ARGUMENT`, a file that can not be read or a stream that fails an `ERR_READ_FAILED`
- `ERR_DECODE_FAILED` is only damaged or invalid audio: ffmpeg stopped by a signal, a program that is not ffmpeg, and a temporary file that can not be written are an `ERR_DECODER_UNAVAILABLE`, any other error a decoder plugin throws is an `ERR_DECODER_BUG`
- a missing or invalid `decoder` is an `InvalidArgumentError`, it was an `InvalidOptionError`; a `signal` that is no `AbortSignal` is an `InvalidArgumentError` too, an empty `ffmpegPath` an `InvalidOptionError`
- a path that can not name a file (too long, a loop of links, a NUL character) and a `file:` URL that names no file path are an `ERR_INVALID_INPUT`
- an unexpected error of `computePeaks` is an `ERR_INTERNAL`, it escaped as it was
- decoded audio of the wrong shape is an `ERR_INVALID_ARGUMENT` given to `computePeaks`, an `ERR_DECODER_BUG` from a decoder; samples that are not numbers from a decoder are an `ERR_DECODE_FAILED`
- the constructor of `WaveformError` takes the fault after the code
- the command line exits with 3 for problems of the environment and 4 for bugs, it exited with 1
- the example server answers 415 for an unsupported format and 503 for problems of the environment, its errors have the fault

## Migrating from version 1

Version 1 was a JavaScript CLI and server, it was never on npm. Version 2:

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

`npm test` builds the library, checks the types and runs the tests with a coverage of 100%. The tests need ffmpeg. To run the tests of one area only: `npm run test-build && node --test-name-pattern="^ffmpeg:" .test-build/test/index.js`.

## Demo song

The demo file `demo/868276.ogg` (it contains MP3 audio despite its extension) is the song "[Hasta Abajo](https://www.jamendo.com/track/868276/hasta-abajo)" by [Kellee Maize](https://www.jamendo.com/artist/357359/kellee-maize), released under [CC BY-SA](https://creativecommons.org/licenses/by-sa/2.0/).

## License

[MIT](LICENSE)
