/**
 * Translates the 7 positional parameters of version 1
 * (DIRECTORY TRACK_ID EXTENSION PEAKS SERVICE OUTPUT_FORMAT DETECT_FORMAT)
 * into the options of version 2; null when argv is not that form.
 */
export declare function translateLegacyArguments(argv: readonly string[]): {
    argv: string[];
    warning: string;
} | {
    error: string;
} | null;
//# sourceMappingURL=legacy.d.ts.map