import { parseArgs } from 'node:util';
import { builtinDecoder } from '../decoders/builtin.js';
import { ffmpegDecoder } from '../decoders/ffmpeg.js';
import { WaveformError } from '../errors.js';
import { generatePeaks } from '../generate.js';
import { translateLegacyArguments } from './legacy.js';
import { loadPlugin, PluginError } from './plugins.js';
const usage = 'usage: waveform-data-generator <file | URL | -> [--peaks <n>] [--method average|rms] [--channels mix|separate] [--decoder ffmpeg|builtin|auto] [--sample-rate <hz>] [--format json|text] [--plugin <package>]';
const help = `${usage}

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
`;
/** A usage error: exit code 2. */
class UsageError extends Error {
}
function parse(argv) {
    try {
        return parseOptions(argv);
    }
    catch (error) {
        throw new UsageError(error.message, { cause: error });
    }
}
function parseOptions(argv) {
    return parseArgs({
        args: [...argv],
        allowPositionals: true,
        strict: true,
        options: {
            'peaks': { type: 'string' },
            'method': { type: 'string' },
            'channels': { type: 'string' },
            'decoder': { type: 'string', default: 'ffmpeg' },
            'sample-rate': { type: 'string' },
            'format': { type: 'string', default: 'json' },
            'plugin': { type: 'string', multiple: true, default: [] },
            'help': { type: 'boolean', default: false },
            'version': { type: 'boolean', default: false },
        },
    });
}
function decodersFor(name, sampleRate) {
    const ffmpeg = () => ffmpegDecoder(sampleRate === undefined ? {} : { sampleRate: Number(sampleRate) });
    switch (name) {
        case 'ffmpeg':
            return [ffmpeg()];
        case 'builtin':
            if (sampleRate !== undefined) {
                throw new UsageError('--sample-rate needs the ffmpeg decoder, the builtin decoder can not resample');
            }
            return [builtinDecoder()];
        case 'auto':
            // only ffmpeg can resample, with a sample rate it decodes every format
            return sampleRate === undefined ? [builtinDecoder(), ffmpeg()] : [ffmpeg()];
        default:
            throw new UsageError(`--decoder has to be ffmpeg, builtin or auto, got ${name}`);
    }
}
function inputFor(argument, io) {
    if (argument === '-') {
        return io.stdin;
    }
    if (/^https?:\/\//i.test(argument)) {
        try {
            return new URL(argument);
        }
        catch (error) {
            throw new UsageError(`${argument} is not a valid URL`, { cause: error });
        }
    }
    return argument;
}
/**
 * For the error event of stdout: the program that reads the output can stop
 * early (a pipe into head), output nobody reads anymore is no error; any other
 * error of stdout still is.
 */
export function ignoreBrokenPipe(error) {
    if (error.code !== 'EPIPE') {
        throw error;
    }
}
/** Runs the command line interface, returns the exit code. */
export async function runCli(argv, io, version) {
    try {
        let args = argv;
        const legacy = translateLegacyArguments(argv);
        if (legacy !== null) {
            if ('error' in legacy) {
                throw new UsageError(legacy.error);
            }
            io.stderr.write(`${legacy.warning}\n`);
            args = legacy.argv;
        }
        const { values, positionals } = parse(args);
        if (values.help) {
            io.stdout.write(help);
            return 0;
        }
        if (values.version) {
            io.stdout.write(`${version}\n`);
            return 0;
        }
        const [input, ...others] = positionals;
        if (input === undefined || others.length > 0) {
            throw new UsageError('one input is needed: a file, a URL, or - to read stdin');
        }
        if (values.format !== 'json' && values.format !== 'text') {
            throw new UsageError(`--format has to be json or text, got ${values.format}`);
        }
        const plugins = [];
        for (const name of values.plugin) {
            plugins.push(await loadPlugin(name, process.cwd()));
        }
        const decoders = [...plugins, ...decodersFor(values.decoder, values['sample-rate'])];
        // the values get checked by generatePeaks
        const options = {
            ...(values.peaks === undefined ? {} : { peaks: Number(values.peaks) }),
            ...(values.method === undefined ? {} : { method: values.method }),
            ...(values.channels === undefined ? {} : { channels: values.channels }),
        };
        const result = await generatePeaks(inputFor(input, io), { ...options, decoder: decoders });
        if (values.format === 'json') {
            const { peaks, duration, sampleRate, channelCount } = result;
            io.stdout.write(`${JSON.stringify({ peaks, duration, sampleRate, channelCount })}\n`);
        }
        else {
            const lines = result.channels === 'mix' ? [result.peaks] : result.peaks;
            io.stdout.write(`${lines.map(line => line.join(',')).join('\n')}\n`);
        }
        return 0;
    }
    catch (error) {
        const exitCode = exitCodeOf(error);
        if (exitCode === 2) {
            io.stderr.write(`${error.message}\n${usage}\n`);
        }
        else if (error instanceof WaveformError) {
            io.stderr.write(`${error.code}: ${error.message}\n`);
        }
        else {
            io.stderr.write(`${String(error)}\n`);
        }
        return exitCode;
    }
}
const exitCodes = { input: 1, environment: 3, bug: 4 };
/**
 * The exit code says whose problem it is: 2 invalid usage, then the fault
 * of the error (1 the input, 3 the environment, 4 a bug); anything that is
 * no error of this package (of any copy) is a bug.
 */
function exitCodeOf(error) {
    if (error instanceof UsageError || error instanceof PluginError) {
        return 2;
    }
    if (!(error instanceof WaveformError)) {
        return 4;
    }
    if (error.code === 'ERR_INVALID_OPTION') {
        return 2;
    }
    // a fault this version does not know (an error of a later copy of the package) is a bug
    return exitCodes[error.fault] ?? 4;
}
//# sourceMappingURL=run.js.map