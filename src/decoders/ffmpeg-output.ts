// helpers for the output of ffmpeg, internal: not exported by the package

/** Error messages keep the end of ffmpeg's error output, where its explanation is. */
export const stderrLimit = 65536

/** Appends data to text, and keeps only the last limit characters. */
export function appendTail(text: string, data: string, limit: number): string {
    const joined = text + data
    return joined.length > limit ? joined.slice(-limit) : joined
}

/** Windows reports the exit code as an unsigned 32-bit number, ffmpeg's codes are negative. */
export function formatExitCode(code: number | null): string {
    return code === null ? 'none, ffmpeg was stopped by a signal' : String(code | 0)
}
