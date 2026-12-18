# waveform-data-generator example server

A small HTTP server that returns the peaks of audio files as JSON, an example of how to use [waveform-data-generator](../../README.md) in your own server. It is not part of the npm package.

It decodes WAV and MP3 in-process (the builtin decoder), and every other format with ffmpeg.

## Run it

Node.js 22.18 or newer runs the TypeScript files directly. In the root of the repository, build the library first, then start the server:

```shell
npm install
npm run build
cd examples/server
npm install
npm start
```

The server listens on `http://127.0.0.1:35000`, change it with the `PORT` and `HOSTNAME` environment variables.

## Endpoints

- `GET /` this page
- `GET /peaks?file=868276.ogg` the peaks of a file of the audio directory (the `demo` directory of the repository); only plain file names are accepted, no paths
- `POST /peaks` the peaks of the audio file in the body of the request, for example `curl --data-binary @song.mp3 http://127.0.0.1:35000/peaks`; uploads are limited to 100 MB (the `maxUploadBytes` option of `createPeaksServer`)

Both accept the options `peaks`, `method` and `channels` as query parameters, for example `/peaks?file=868276.ogg&peaks=100&method=rms`.

The response is the result of `generatePeaks`: `{ "channels": "mix", "peaks": [...], "duration": 272.9, "sampleRate": 44100, "channelCount": 2 }`.

Errors are JSON too, `{ "error": { "code": "ERR_INVALID_OPTION", "message": "..." } }`, with the status 400 for invalid requests, 404 for missing files, 413 for uploads larger than the limit, 422 for audio that is empty, too short or can not be decoded, and 500 for errors of the server (like a missing ffmpeg). When the client disconnects, the server stops decoding.

## Tests

```shell
npm test
```
