# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Generates waveform peaks (a list of 0–100 integers) from audio files, through a CLI or a small HTTP server. The output is consumed by the separate [waveform-visualizer](https://github.com/chrisweb/waveform-visualizer) client.

## Commands

`ffmpeg` and `ffprobe` must be on the PATH, also for the tests: they are spawned as child processes, not installed through npm.

- `npm run start`: start the server on `127.0.0.1:35000` (override with the `PORT` / `HOSTNAME` env vars; `PORT=0` picks a free port and the log shows which)
- `node cli ./demo 868276 ogg 200 local json false`: run the CLI on the bundled demo song
- `npm run lint` / `npm run lint-fix`: ESLint, `--max-warnings 0`
- `npm test`: all tests with c8, which fails the run below 100% statements, branches, functions or lines
- `node --test-name-pattern="download" test/index.js`: run only the tests whose name matches, without coverage

The CLI requires exactly 7 positional arguments: `SERVER_DIRECTORY TRACK_ID EXTENSION PEAKS_AMOUNT SERVICE OUTPUT_FORMAT DETECT_FORMAT`. `DETECT_FORMAT` is `true` (ask ffprobe), `false` (assume 44100 Hz mono) or `sr=22050` (mono at that sample rate).

CI (`.github/workflows/ci.yml`) runs lint and tests on Node 20, 22, 24, 26 (Linux) and 26 (Windows). On Linux it downloads a static ffmpeg build from the GitHub releases of BtbN/FFmpeg-Builds, because installing the Ubuntu package sometimes took up to half an hour; Windows uses `choco`. Node 20 is the oldest version the dependencies support (`marked` 18, ESLint 10, c8 12); keep supporting old versions for as long as the dependencies allow.

## Releases

Every release follows these steps:

1. Make sure there is a ticket (a GitHub issue) that explains everything that is in the release, like #4.
2. Work on a ticket branch, never directly on `main`. Branch names are descriptive snake_case (`tests_ci_and_bug_fixes`), commit messages start with the ticket number (`#4 add tests`).
3. Merge into `main` only when everything is fully tested, for a stable release. For a beta release, merge into the `beta` branch.
4. The user publishes the releases on npm manually: never run `npm publish`.
5. After a release, publish a release note on GitHub with its releases tool (`gh release create`).
6. When the stable release is done, mark the ticket as resolved, with a reference to the PR (closes PR #XY).

In the PR description, refer to the ticket with `refs #N`, not `closes #N`: GitHub closes a ticket as soon as a PR with `closes #N` gets merged into `main`, which is before the release is done.

Plans and design documents (brainstorming specs, implementation plans) go into `plans/`, which is git-ignored: they stay local and never get committed. Use it instead of the default locations of planning skills (like `docs/superpowers/`).

## Architecture

Both entry points pass a `queryObject` of raw strings to `getWaveData` in `server/library/waveformData.js`. All parsing, defaults and validation of parameters live there (`queryObjectToOptions`, `validateOptions`), so the CLI and the web interface accept the same values. `getWaveData` uses `getLocalWaveData` for the service `local` and `getRemoteWaveData` for any other service.

- `server.js` only starts listening; the routes (`/` renders README.md, `/getwavedata` returns the peaks) are in `createWaveformServer` in `server/bootstrap.js`, which the tests start in-process on port 0.
- `getRemoteWaveData` sets the remote host and path per service (a `switch` where every unknown service falls through to jamendo; add new services there), then `FileDownloader` downloads the track unless `<serverDirectory>/<trackId>.<trackFormat>` already exists. It only keeps a file after a 200 response that was written completely.
- `AudioDataAnalyzer` runs ffprobe and ffmpeg through `runCommand`, which reports once, on `close`, and passes ffmpeg's own error text on. `getPeaks` keeps the decoded 16-bit PCM as one buffer, sums the absolute samples into `peaksAmount` equal buckets and scales them to percent of the largest bucket. Samples that do not fill a whole bucket at the end are dropped.

Everything uses Node-style `callback(error, result)`, where errors are mostly plain strings; the server returns them as `{ "error": "..." }` with status 500.

## Tests

`test/index.js` uses `node:test` and runs top to bottom (top-level `await test(...)`).

- `test/fixtures/` holds the peaks of the demo song as the generator produced them before the tests existed. Real ffmpeg decodes the song, and `assertPeaksMatch` allows a difference of 1 per peak because ffmpeg builds round differently.
- Small WAV files built by `createWav` give peaks that can be calculated by hand.
- No test uses the network: `fakeJamendo` mocks `https.request` and calls `syncBuiltinESMExports()`, which is needed because the library imports `request` as a named export. Mocks of `fs` work the same way.
- The CLI and `server.js` tests run real child processes; c8 collects the coverage of the CLI children, but not of the killed server, so `server.js` is not in the coverage report.
- Every test works in a temporary copy, never in `demo/` or `downloads/`. A `process.once('exit')` handler removes it; don't use the `after()` hook of `node:test`, with top-level awaited tests it runs after the first test.
- 100% coverage only means every line ran: to check that a test really protects a behaviour, break the code on purpose and run the tests.

## Things to know

- The server is a local tool, not deployed. There is no client in this repo (the old `client/` folder was removed in 2023): the demo that draws and plays a waveform is `examples/simple-waveform` in the waveform-visualizer repo, which runs its own server, also on port 35000 by default.
- `demo/868276.ogg` contains mp3 audio; ffmpeg detects the codec from the content, not the extension.
- The `files` list in `package.json` limits the npm package to `cli.js`, `server.js` and `server/` (npm adds README, LICENSE and package.json); a test runs `npm pack --dry-run` and fails on any other file, so the demo song, tests and dev files never get published.
- The code uses 4-space indentation and no semicolons (enforced by ESLint), although `.editorconfig` says 2 spaces.
