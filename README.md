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

Every error is a `WaveformError` with a `code`:

| Code | Class | When |
| --- | --- | --- |
| `ERR_INVALID_OPTION` | `InvalidOptionError` | an option has an invalid value, `option` names it |
| `ERR_INVALID_INPUT` | `InvalidInputError` | the input can not be read: a file that does not exist or that can not be read (the message says why, for example `EACCES`), a stream that fails or that does not give bytes |
| `ERR_DOWNLOAD_FAILED` | `DownloadFailedError` | the download of a URL failed, see `url`; `status` is the error status of the server, or undefined when there was no response (the network, see `cause`) |
| `ERR_UNSUPPORTED_FORMAT` | `UnsupportedFormatError` | none of the decoders can decode the format, see `format` and `decoders` |
| `ERR_DECODER_UNAVAILABLE` | `DecoderUnavailableError` | a decoder can not run, for example ffmpeg is not installed |
| `ERR_DECODE_FAILED` | `DecodeFailedError` | decoding failed, for example a damaged file; the message includes the explanation of ffmpeg |
| `ERR_NO_AUDIO` | `NoAudioError` | the input is empty, has no samples, or has no audio stream (an image, a video without sound) |
| `ERR_NOT_ENOUGH_SAMPLES` | `NotEnoughSamplesError` | the audio has fewer samples than the number of peaks requested |

```js
import { generatePeaks, WaveformError } from 'waveform-data-generator'

try {
    await generatePeaks('song.mp3', { decoder })
} catch (error) {
    if (error instanceof WaveformError && error.code === 'ERR_DECODER_UNAVAILABLE') {
        // ffmpeg is missing
    }
}
```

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

The output goes to stdout: JSON (`{"peaks":[...],"duration":272.9,"sampleRate":44100,"channelCount":2}`), or with `--format text` the peaks separated by commas, one line per channel. The exit code is 0 on success, 1 when the peaks could not be computed (the error code and message go to stderr), and 2 for invalid usage.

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

The command line loads plugins with `--plugin <package>`: the default export of the package has to be a decoder plugin, or a function that returns one. It gets found from the current directory: a package with `exports` (or a file of it, like `some-package/decoder`) the way `import` finds it, with the conditions `import`, `node` and `default`; any other package, a file (also without extension) or a directory the way `require.resolve` finds it.

## Example server

[examples/server](examples/server) is an HTTP server that returns the peaks of audio files, a standalone example of how to use the library, it is not part of the npm package.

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
