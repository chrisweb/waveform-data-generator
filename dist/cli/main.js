#!/usr/bin/env node
import { createRequire } from 'node:module';
import { ignoreBrokenPipe, runCli } from './run.js';
// the package reads its own package.json (a self-reference through the
// exports of package.json), wherever it is installed
const { version } = createRequire(import.meta.url)('waveform-data-generator/package.json');
process.stdout.on('error', ignoreBrokenPipe);
process.exitCode = await runCli(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin }, version);
//# sourceMappingURL=main.js.map