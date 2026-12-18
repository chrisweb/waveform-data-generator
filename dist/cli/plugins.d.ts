import type { DecoderPlugin } from '../types.js';
/** A plugin that can not be loaded: a usage error of the command line. */
export declare class PluginError extends Error {
}
/** Loads a decoder plugin: its default export is a plugin, or a function that returns one. */
export declare function loadPlugin(name: string, directory: string): Promise<DecoderPlugin>;
//# sourceMappingURL=plugins.d.ts.map