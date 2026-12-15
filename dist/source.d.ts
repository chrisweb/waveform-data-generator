/**
 * Wraps the bytes of the input, so that every source behaves the same:
 * aborting stops waiting for a source that stopped sending, errors of the
 * source become an InvalidInputError, chunks have to be bytes, and closing
 * the wrapper releases the source (a file, a download, a stream).
 */
export declare function guardSource(bytes: AsyncIterable<Uint8Array>, signal: AbortSignal | undefined): AsyncGenerator<Uint8Array>;
//# sourceMappingURL=source.d.ts.map