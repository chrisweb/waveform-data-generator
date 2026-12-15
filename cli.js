import { getWaveData } from './server/library/waveformData.js'

const parameters = process.argv.slice(2)

if (parameters.length !== 7) {

    const error = 'invalid parameters length, please call the cli with the following parameters: node cli SERVER_PATH TRACK_NAME TRACK_EXTENSION AMOUT_OF_PEAKS LOCAL_OR_REMOTE_SERVICENAME PEAKSLIST_OUTPUT_FORMAT TRACK_FORMAT_DETECTION\n'

    process.stderr.write(error + '\n')

    process.exitCode = 1

} else {

    const [serverDirectory, trackId, trackFormat, peaksAmount, service, outputFormat, detectFormat] = parameters

    // the values get parsed (peaksAmount, detectFormat, ...) the same way
    // as the parameters of the web interface
    const queryObject = { serverDirectory, trackId, trackFormat, peaksAmount, service, detectFormat }

    getWaveData(queryObject, function outputResponseFunction(error, peaks) {

        // the exit code gets set instead of calling process.exit, which
        // could end the process before the output got written
        if (error) {
            process.stderr.write(error + '\n')
            process.exitCode = 1
            return
        }

        // outputFormat can be json or text
        if (outputFormat.toLowerCase() === 'json') {
            process.stdout.write(JSON.stringify({ peaks }) + '\n')
        } else {
            process.stdout.write(peaks.join(',') + '\n')
        }

    })

}
