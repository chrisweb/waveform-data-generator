import { DecodeFailedError, InvalidOptionError, NoAudioError, UnsupportedFormatError, WaveformError } from './errors.js';
import { detectFormat } from './format.js';
import { openInput, peek } from './input.js';
import { resolvePeaksOptions } from './options.js';
import { createPeaksAccumulator } from './peaks.js';
// enough bytes to recognize every format detectFormat knows
const headLength = 12;
export function isDecoderPlugin(value) {
    const candidate = value;
    return typeof candidate?.name === 'string' && typeof candidate.canDecode === 'function' && typeof candidate.decode === 'function';
}
function resolveDecoders(decoder) {
    const decoders = Array.isArray(decoder) ? decoder : [decoder];
    if (decoders.length === 0 || !decoders.every(isDecoderPlugin)) {
        throw new InvalidOptionError('decoder', 'decoder has to be a decoder plugin or a list of decoder plugins, like builtinDecoder() or ffmpegDecoder()');
    }
    return decoders;
}
async function decode(encoded, decoders, options) {
    const { signal } = options;
    const accumulator = createPeaksAccumulator(resolvePeaksOptions(options));
    const { head, bytes } = await peek(encoded.bytes, headLength);
    if (head.length === 0) {
        throw new NoAudioError('the input is empty');
    }
    const format = detectFormat(head);
    const decoder = decoders.find(candidate => candidate.canDecode(format));
    if (decoder === undefined) {
        throw new UnsupportedFormatError(format, decoders.map(candidate => candidate.name));
    }
    const input = encoded.path === undefined ? { bytes } : { bytes, path: encoded.path };
    try {
        // leaving the loop early (an error or an abort) closes the decoder
        for await (const chunk of decoder.decode(input, signal === undefined ? { format } : { format, signal })) {
            signal?.throwIfAborted();
            accumulator.add(chunk);
        }
    }
    catch (error) {
        if (error instanceof WaveformError || signal?.aborted === true) {
            throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new DecodeFailedError(decoder.name, `the ${decoder.name} decoder failed: ${message}`, { cause: error });
    }
    return accumulator.finish();
}
export async function generatePeaks(input, options) {
    // invalid options get reported before anything gets read
    resolvePeaksOptions(options);
    const decoders = resolveDecoders(options.decoder);
    const { signal } = options;
    try {
        const encoded = await openInput(input, signal);
        return await decode(encoded, decoders, options);
    }
    catch (error) {
        // whatever stopped because of the abort, the reason is the answer
        if (signal?.aborted === true) {
            throw signal.reason;
        }
        throw error;
    }
}
//# sourceMappingURL=generate.js.map