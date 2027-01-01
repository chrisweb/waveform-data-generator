# Contributing to waveform-data-generator

## contributing (help / PRs appreciated 😊)

please first open a ticket on the [github issues page](https://github.com/chrisweb/waveform-data-generator/issues) of this project and explain what fix or improvement you want to provide (remember the github ticket number, you will need it for the commit message later on). For a bug, the bug report form asks for what is needed to reproduce it: the code or the command, the audio (or its format and how it was made), the versions, and the error with its code and fault

go to the [github page of this project](https://github.com/chrisweb/waveform-data-generator) and hit the fork button, then clone your fork:

```shell
git clone https://github.com/YOUR_GITHUB_USER/waveform-data-generator.git
```

the work on the next version happens in the `beta` branch (right now version 2), start your changes from there, in a branch of their own:

```shell
git checkout beta
git checkout -b a_name_that_says_what_it_does
```

when you are done coding, build, run the tests and the linting (see below), then commit your changes (if your commit is related to a ticket, start your commit message with "#TICKET_NUMBER", this will "link" the commit to the ticket)

```shell
git commit -m "#TICKET_NUMBER commit message"
```

now open the github page of your fork and hit the pull request button, the pull request goes into the `beta` branch (`main` only gets the stable releases). In its description refer to the ticket with `refs #TICKET_NUMBER` (not `closes`: the ticket stays open until the release). The CI runs the lint and all the tests of your pull request, on Linux and Windows

## the goal of this project

compute the peaks of audio files, server-side (Node.js), as a library and a command line tool, with ffmpeg or with the builtin decoders that need no program. A few things it keeps:

* the peaks stay within 1 of what version 1 computed for the demo song, and the `rms` peaks within 1 of the reference algorithm in `test/reference/holoarcade.ts`
* the memory it needs does not grow with the length of the audio: the audio gets processed chunk by chunk
* every error says what went wrong (its `code`) and whose problem it is (its `fault`: `input`, `environment` or `bug`), see the errors in the [README](README.md#errors); an error must never be blamed on the wrong party
* the package runs in Node.js only, not in browsers: the demo page shows peaks that got generated ahead of time

## development: setup

install a current version of [Node.js](https://nodejs.org), 20 or newer (the CI tests Node.js 20, 22, 24 and 26), and [ffmpeg](https://ffmpeg.org/download.html): the tests decode real audio, `ffmpeg` has to be in the PATH

install the dependencies (also the ones of the example server: the linting type-checks it):

```shell
npm ci
cd examples/server
npm ci
```

## development: build

```shell
npm run build
```

the build (the `dist` folder) is part of the repository: when you change the source code (`src/`), rebuild it and commit it together with your changes, the CI checks that `dist` matches the source (`npm test` rebuilds it too)

## development: linting

```shell
npm run lint
```

it checks the source, the tests, the demo page, the example server and the configuration, warnings fail it too (`npm run lint-fix` fixes what it can)

## development: tests

```shell
npm test
```

it builds the library, checks the types, and runs the tests with the coverage, which has to be 100%

* a bug fix comes with a test that fails without the fix
* 100% coverage only means that every line ran: to check that a test protects what it is about, break the code on purpose and run the tests
* no test uses the network
* `test/types.ts` never runs, the type check checks it: it keeps the published types honest
* the help of the command line in the README is a copy of the real one, a test compares them

to run the tests of one area only (every test name starts with its area: `errors:`, `format:`, `input:`, `peaks:`, `generate:`, `builtin:`, `wav-stream:`, `ffmpeg:`, `cli:`, `package:`):

```shell
npm run test-build
node --test-name-pattern="^ffmpeg:" .test-build/test/index.js
```

### the demo page

the demo page (`examples/demo`, published on [GitHub Pages](https://chrisweb.github.io/waveform-data-generator/)) has its own tests, they run in Chromium, Firefox and WebKit (install them once with `npx playwright install chromium firefox webkit`):

```shell
npm run test-demo
```

its peaks got generated with the package, one file per setting. When a change gives other peaks, generate them again (the CI fails otherwise):

```shell
npm run demo-peaks
```

the page has to work on iOS 16: no CSS nesting, no `color-mix()` and no `light-dark()`, and no request to another server

### the example server

it runs with Node.js 22.18 or newer, which runs its TypeScript directly:

```shell
cd examples/server
npm ci
npm start
npm test
```
