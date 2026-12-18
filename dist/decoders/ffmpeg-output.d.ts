/** Error messages keep the end of ffmpeg's error output, where its explanation is. */
export declare const stderrLimit = 65536;
/** Appends data to text, and keeps only the last limit characters. */
export declare function appendTail(text: string, data: string, limit: number): string;
/** Windows reports the exit code as an unsigned 32-bit number, ffmpeg's codes are negative. */
export declare function formatExitCode(code: number | null): string;
//# sourceMappingURL=ffmpeg-output.d.ts.map