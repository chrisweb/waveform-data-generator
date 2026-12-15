export interface CliIo {
    stdout: {
        write(text: string): unknown;
    };
    stderr: {
        write(text: string): unknown;
    };
    stdin: AsyncIterable<Uint8Array>;
}
/** Runs the command line interface, returns the exit code. */
export declare function runCli(argv: readonly string[], io: CliIo, version: string): Promise<number>;
//# sourceMappingURL=run.d.ts.map