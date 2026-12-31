import { InvalidArgumentError, ReadFailedError, WaveformError } from './errors.js'

/**
 * Wraps the bytes of the input, so that every source behaves the same:
 * aborting stops waiting for a source that stopped sending, errors of the
 * source become a ReadFailedError, chunks have to be bytes, and closing
 * the wrapper releases the source (a file, a download, a stream).
 */
export async function* guardSource(bytes: AsyncIterable<Uint8Array>, signal: AbortSignal | undefined): AsyncGenerator<Uint8Array> {
    const iterator = bytes[Symbol.asyncIterator]()
    let stopWaiting = (): void => undefined
    // rejects when the signal aborts, the race below needs it
    const aborted = new Promise<never>((_resolve, reject) => {
        if (signal !== undefined) {
            const onAbort = (): void => {
                reject(signal.reason as Error)
            }
            signal.addEventListener('abort', onAbort, { once: true })
            stopWaiting = () => {
                signal.removeEventListener('abort', onAbort)
            }
        }
    })
    // the abort can happen while nothing waits for it
    aborted.catch(() => undefined)
    try {
        for (;;) {
            signal?.throwIfAborted()
            let result: IteratorResult<unknown>
            try {
                result = await Promise.race([iterator.next(), aborted])
            } catch (error) {
                // an abort, and an error that already says what went wrong (a
                // guarded source inside another one), stay as they are
                if (signal?.aborted === true || error instanceof WaveformError) {
                    throw error
                }
                throw new ReadFailedError('reading the input failed', { cause: error })
            }
            if (result.done === true) {
                return
            }
            if (!(result.value instanceof Uint8Array)) {
                throw new InvalidArgumentError('input', `the input has to be a stream of bytes (Uint8Array), it gave a ${typeof result.value}`)
            }
            yield result.value
        }
    } finally {
        stopWaiting()
        // not awaited: a source that stopped sending would never finish
        Promise.resolve(iterator.return?.()).catch(() => undefined)
    }
}
