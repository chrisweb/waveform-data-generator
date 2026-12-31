export interface CliIo {
    stdout: {
        write(text: string): unknown;
    };
    stderr: {
        write(text: string): unknown;
    };
    stdin: AsyncIterable<Uint8Array>;
}
/**
 * For the error event of stdout: the program that reads the output can stop
 * early (a pipe into head), output nobody reads anymore is no error; any other
 * error of stdout still is.
 */
export declare function ignoreBrokenPipe(error: NodeJS.ErrnoException): void;
/** Runs the command line interface, returns the exit code. */
export declare function runCli(argv: readonly string[], io: CliIo, version: string): Promise<number>;
//# sourceMappingURL=run.d.ts.map