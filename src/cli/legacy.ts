import { join } from 'node:path'

/**
 * Translates the 7 positional parameters of version 1
 * (DIRECTORY TRACK_ID EXTENSION PEAKS SERVICE OUTPUT_FORMAT DETECT_FORMAT)
 * into the options of version 2; null when argv is not that form.
 */
export function translateLegacyArguments(argv: readonly string[]): { argv: string[], warning: string } | { error: string } | null {
    if (argv.length !== 7 || argv.some(argument => argument.startsWith('-'))) {
        return null
    }
    const [directory, trackId, extension, peaks, service, outputFormat, detectFormat] = argv as [string, string, string, string, string, string, string]
    if (service.toLowerCase() !== 'local') {
        return { error: 'providers were removed in v2, pass the URL of the audio file instead' }
    }
    const translated = [
        join(directory, `${trackId}.${extension}`),
        ...['--peaks', peaks],
        ...['--format', outputFormat.toLowerCase() === 'json' ? 'json' : 'text'],
    ]
    // DETECT_FORMAT: true and false are what v2 always does, sr=N resamples
    const sampleRate = /^sr=(\d+)$/i.exec(detectFormat)?.[1]
    if (sampleRate !== undefined) {
        translated.push('--sample-rate', sampleRate)
    }
    return {
        argv: translated,
        warning: 'the 7 positional parameters of v1 are deprecated, use: waveform-data-generator <file> --peaks <n> --format <json|text>',
    }
}
