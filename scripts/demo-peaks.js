// generates the peaks of the demo page with this package (its build in dist,
// through its own name like any other project), one file per setting of the
// page; with --check it only compares the files with what the package computes
// now, and exits with 1 when one of them differs (CI)
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { generatePeaks } from 'waveform-data-generator'
import { builtinDecoder } from 'waveform-data-generator/builtin'

const song = new URL('../examples/demo/athena_karl_casey.mp3', import.meta.url)
const directory = new URL('../examples/demo/peaks/', import.meta.url)
const check = process.argv.includes('--check')

const decoder = builtinDecoder()
const different = []
await mkdir(directory, { recursive: true })

for (const peaks of [50, 100, 200, 400, 800]) {
    for (const method of ['average', 'rms']) {
        for (const channels of ['mix', 'separate']) {
            const result = await generatePeaks(song, { decoder, peaks, method, channels })
            const name = `${String(peaks)}-${method}-${channels}.json`
            const text = `${JSON.stringify(result)}\n`
            if (check) {
                const committed = await readFile(new URL(name, directory), 'utf8').catch(() => '')
                if (committed !== text) {
                    different.push(name)
                }
            } else {
                await writeFile(new URL(name, directory), text)
            }
        }
    }
}

if (check && different.length > 0) {
    console.error(`the peaks of the demo page are not what the package computes, run npm run demo-peaks: ${different.join(', ')}`)
    process.exitCode = 1
} else {
    console.log(check ? 'the peaks of the demo page are up to date' : 'the peaks of the demo page got generated')
}
