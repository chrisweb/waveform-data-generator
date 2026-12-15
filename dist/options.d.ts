import type { ChannelMode, PeaksMethod, PeaksOptions } from './types.js';
export interface ResolvedPeaksOptions {
    peaks: number;
    method: PeaksMethod;
    channels: ChannelMode;
}
/** Checks the options and fills in the defaults. */
export declare function resolvePeaksOptions(options: PeaksOptions | undefined): ResolvedPeaksOptions;
//# sourceMappingURL=options.d.ts.map