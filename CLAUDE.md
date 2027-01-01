# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

A TypeScript library and CLI, published on npm, that computes waveform peaks (integers 0–100) from audio, server-side only (Node.js 20+). Audio gets decoded with ffmpeg or in-process (WAV and MP3). The peaks are drawn by the separate [waveform-visualizer](https://github.com/chrisweb/waveform-visualizer).

## Commands

- `npm test`: build (`dist/`), type check (`tsc --noEmit`, includes `test/types.ts`), then compile the tests to `.test-build/` and run them with c8, which fails below 100% statements, branches, functions or lines of `src/`
- `npm run test-build && node --test-name-pattern="^ffmpeg:" .test-build/test/index.js`: run one area of the tests (every test name starts with its area: `errors:`, `format:`, `input:`, `peaks:`, `generate:`, `builtin:`, `wav-stream:`, `ffmpeg:`, `cli:`, `package:`), without coverage
- `npm run lint` / `npm run lint-fix`: ESLint (typescript-eslint strictTypeChecked + stylisticTypeChecked, @stylistic), `--max-warnings 0`; it also type-checks `examples/server`, whose dependencies have to be installed (`npm ci` in `examples/server`)
- `node dist/cli/main.js demo/868276.ogg --format text`: run the CLI on the demo song
- in `examples/server` (Node.js 22.18+, runs the TypeScript directly): `npm start`, `npm run typecheck`, `npm test`
- the demo page (`examples/demo`): `npm run demo-peaks` generates its peaks with the package (`-- --check` only compares, CI runs that), `npm run demo-build` copies the page and waveform-visualizer's `dist/` into `.demo-build/`, `npm run test-demo` tests it with Playwright in Chromium, Firefox and WebKit

ffmpeg must be on the PATH for the tests. `dist/` is committed: `npm test` empties and rebuilds it, commit it with the sources (CI fails when it does not match, new files included). The package also contains `src/`, the sources the source maps point to.

CI (`.github/workflows/ci.yml`) runs lint and tests on Node 20, 22, 24, 26 (Linux) and 26 (Windows), checks `dist/` on Linux and runs the example's tests on Node 22+; a job of its own checks the peaks of the demo page and tests the page in the three browsers of Playwright, in the container image of Playwright (`mcr.microsoft.com/playwright`, it has the browsers and their system packages; installing those through apt took over 20 minutes when the Ubuntu mirror was slow): when `playwright` gets updated, the version of the image in `ci.yml` has to follow. On Linux it downloads a static ffmpeg build from the GitHub releases of BtbN/FFmpeg-Builds, because installing the Ubuntu package sometimes took up to half an hour; Windows uses `choco`. Node 20 is the oldest version the dependencies support (ESLint 10, c8 12 need 20.19); `@types/node` stays on 20.x so the code only uses Node 20 APIs. TypeScript stays on 6.0 until typescript-eslint supports TypeScript 7 in its normal range (#18): 8.79 accepts `typescript` below 6.1 only, its TypeScript 7 backend is experimental and needs both versions; the code itself builds and passes with TypeScript 7.1 unchanged. Keep supporting old versions for as long as the dependencies allow.

## Releases

Every release follows these steps:

1. Make sure there is a ticket (a GitHub issue) that explains everything that is in the release, like #4 and #6.
2. Work on a ticket branch, never directly on `main`. Branch names are descriptive snake_case (`typescript_library_v2`), commit messages start with the ticket number (`#6 add tests`).
3. Merge into `main` only when everything is fully tested, for a stable release. For a beta release, merge into the `beta` branch.
4. The user publishes the releases on npm manually: never run `npm publish`.
5. After a release, publish a release note on GitHub with its releases tool (`gh release create`).
6. When the stable release is done, mark the ticket as resolved, with a reference to the PR (closes PR #XY).

`CONTRIBUTING.md` explains the same process to contributors (and the commands below): keep it in step. The issue forms are in `.github/ISSUE_TEMPLATE`; with 2.0.0 stable, their README link changes from `beta` to `main`.

In the PR description, refer to the ticket with `refs #N`, not `closes #N`: GitHub closes a ticket as soon as a PR with `closes #N` gets merged into `main`, which is before the release is done.

Plans and design documents (brainstorming specs, implementation plans) go into `plans/`, which is git-ignored: they stay local and never get committed. Use it instead of the default locations of planning skills (like `docs/superpowers/`).

## Architecture

Three entry points (`exports` in package.json): `.` (`src/index.ts`: `generatePeaks`, `computePeaks`, the errors, the types), `./ffmpeg` (`src/decoders/ffmpeg.ts`) and `./builtin` (`src/decoders/builtin.ts`), so an ffmpeg user never loads the WebAssembly decoder. The bin is `src/cli/main.ts`.

`generatePeaks` (`src/generate.ts`): check the options (before any I/O) → `openInput` turns any input into a byte stream (`src/input.ts`; a string is always a path, URLs go through `fetch`, bytes in memory come in 64 KiB slices) → `guardSource` (`src/source.ts`) wraps it: it races every read against the abort signal (a stalled stream still aborts), turns read errors into `ReadFailedError` and non-byte chunks into `InvalidArgumentError`, and gets closed at the end in every case (ffmpeg reads paths itself, so the stream would stay open) → `peek` 10 bytes, `headLength` says how many more an ID3 tag needs → `detectFormat` by magic bytes behind the tag, MP3 only with a valid frame header (`src/format.ts`) → the first decoder whose `canDecode(format)` is true → its chunks go into the accumulator (`src/peaks.ts`), with a turn of the event loop (`setImmediate`) after each chunk so that timers like `AbortSignal.timeout` fire also for audio in memory. Errors a decoder throws that are not `WaveformError`s become `DecoderBugError`, any other unexpected error `InternalError`; once the signal is aborted, everything rejects with `signal.reason`.

- **Errors** (`src/errors.ts`): every error has a `code` (one cause) and a `fault` (`input`, `environment`, `bug`; a download's follows its status); the tables are in the README. `instanceof WaveformError` checks a `Symbol.for` brand, so errors of another copy of the package (a plugin's) pass; inside the product, errors are told apart by `code` and `fault`, never by `instanceof` of a subclass. The checks of decoded audio (`src/peaks.ts`) get their errors from the caller (`AudioProblems`): `computePeaks` makes them `InvalidArgumentError`, `generatePeaks` `DecoderBugError` (wrong shape) or `DecodeFailedError` (NaN). The builtin decoder labels its libraries' errors `DecodeFailedError` itself; the command line maps faults to exit codes 1, 3, 4 (2 usage), the example server to statuses.
- **Decoder plugins** (`DecoderPlugin` in `src/types.ts`): `canDecode(format)` and `decode(input, { format, signal })`, an async iterable of `{ channelData: Float32Array[], sampleRate }`. Decoders must release everything when the iteration stops early.
- **builtin**: streaming decoders of `@audio/decode-wav` (`decoder()`) and `mpg123-decoder`; both give identical samples for any chunk size. MP3 fails with `DecodeFailedError` when mpg123 reports more errors than decoded frames (early after 16 errors, else at the end), so garbage never becomes invented peaks. mpg123 always decodes to two channels: the channel mode of the first frame header decides whether a mono MP3 passes on only one. RF64 (`'rf64'`) is declined: `@audio/decode-wav` rejects it, ffmpeg decodes it.
- **ffmpeg**: ffmpeg writes a 32-bit float WAV stream to stdout (`-f wav -acodec pcm_f32le`), `src/decoders/wav-stream.ts` reads it (its header has `0xFFFFFFFF` as sizes, the channels and the sample rate come from it, no ffprobe). Paths go to ffmpeg as `file:<path>`, other inputs through stdin; MP4 without a path goes through a temporary file (ffmpeg has to seek). An input error while piping wins over the exit code; a failed ffmpeg's stderr (its last 64 KB, `src/decoders/ffmpeg-output.ts`) wins over the output parse error, and "does not contain any stream" becomes `NoAudioError`.
- **The accumulator** sums the measured value (`|sample|` for average, `sample²` for rms; mix averages the channels first) in fine windows; at `max(262144, peaks * 64)` windows, neighbouring pairs get merged, so memory stays flat. At the end, every peak gets `floor(frames / peaks)` frames (like v1 and holoarcade) and a fine window on a peak boundary gets split in proportion. Results are within 1 of exact peak windows; with one sample per fine window (short audio) they are exact.

## Tests

`test/index.ts` imports every `*.test.ts` file (Node 20's test runner has no globs); tests run top to bottom with top-level `await test(...)`.

- Don't use the `after()` hook of `node:test`: with top-level awaited tests it runs after the first test; temporary directories are removed in `finally` (`withTemporaryDirectory`) or with `process.once('exit')`.
- `test/fixtures/demo-mono-44100.json` holds the peaks v1 computed for the demo song; v2 must stay within 1 (`assertPeaksClose`) with both decoders.
- `test/reference/holoarcade.ts` is a copy of holoarcade's waveform algorithm, the oracle for the `rms` method (within 1); don't change it.
- `createWav` builds WAV files whose peaks can be calculated by hand.
- No test uses the network: `mockFetch` replaces the global `fetch` and, like the real one, ends the download right away when the signal aborts (a `pipeThrough` with a signal would wait for writes that never settle). To mock a named import of a Node module (like `spawn`), use `mock.method` and `syncBuiltinESMExports()`.
- `test/types.ts` never runs, `tsc` checks it (`@ts-expect-error` lines included): keep the public types honest.
- 100% coverage only means every line ran: to check that a test protects a behaviour, break the code on purpose and run the tests.

## Things to know

- There is no browser support and no client. `examples/server` is a standalone example of the library, not published.
- The demo page (`examples/demo`, published on GitHub Pages by `.github/workflows/demo.yml` from `beta` until 2.0.0 is stable) shows peaks generated ahead of time, one JSON file per setting in `examples/demo/peaks/`: they never get computed in the browser. Regenerate them (`npm run demo-peaks`) when the algorithm changes, CI fails otherwise. The song is "Athena" by Karl Casey (CC BY 4.0, `examples/demo/CREDITS.txt`), its credit stays visible on the page. The page has to work on iOS 16: no css nesting, `light-dark()` or `color-mix()`. Its look comes from the demo page of waveform-visualizer. `examples/demo/waveform.png` is the picture at the top of the README (linked on GitHub Pages, npm would look for a relative one on `main`): a screenshot of the `.horizon` element of the page, light theme, 1200 px wide at twice the resolution; take it again when the look changes.
- `demo/868276.ogg` contains MP3 audio; the format is detected by the content, never the extension.
- `src/types.ts` only holds types (it is excluded from coverage), keep runtime code out of it.
- `noUncheckedIndexedAccess` is on: typed array reads in hot loops use `as number`, `!` is forbidden.
- The code uses 4-space indentation and no semicolons (enforced by ESLint), although `.editorconfig` says 2 spaces.
