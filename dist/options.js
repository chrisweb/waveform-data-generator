import { InvalidOptionError, safeString } from './errors.js';
const methods = ['average', 'rms'];
const channelModes = ['mix', 'separate'];
/** Checks the options and fills in the defaults. */
export function resolvePeaksOptions(options) {
    const peaks = options?.peaks ?? 200;
    const method = options?.method ?? 'average';
    const channels = options?.channels ?? 'mix';
    if (!Number.isSafeInteger(peaks) || peaks < 1) {
        throw new InvalidOptionError('peaks', `peaks has to be a positive integer, got ${safeString(peaks)}`);
    }
    if (!methods.includes(method)) {
        throw new InvalidOptionError('method', `method has to be ${methods.join(' or ')}, got ${safeString(method)}`);
    }
    if (!channelModes.includes(channels)) {
        throw new InvalidOptionError('channels', `channels has to be ${channelModes.join(' or ')}, got ${safeString(channels)}`);
    }
    return { peaks, method, channels };
}
//# sourceMappingURL=options.js.map