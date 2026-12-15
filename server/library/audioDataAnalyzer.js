import { spawn as childProcessSpawn } from 'child_process'

/**
 *
 * audio data analyzer
 *
 * credits: inspired by https://github.com/jhurliman/node-pcm
 *
 */

/**
 *
 * runs a command (ffmpeg or ffprobe), passes every chunk of its output to
 * onData and calls the callback once the process is done
 *
 * @param {string} command
 * @param {Array} commandArguments
 * @param {function} onData
 * @param {function} callback
 * @returns {undefined}
 */
const runCommand = function runCommandFunction(command, commandArguments, onData, callback) {

    const commandSpawn = childProcessSpawn(command, commandArguments)

    let stderrOutput = ''
    let finished = false

    const finish = function finishFunction(error) {

        // a command that can not be started emits an error and then
        // closes, only the first of the two gets reported
        if (!finished) {
            finished = true
            callback(error)
        }

    }

    commandSpawn.stdout.on('data', onData)

    commandSpawn.stderr.setEncoding('utf8')

    commandSpawn.stderr.on('data', function (data) {
        stderrOutput += data
    })

    commandSpawn.on('error', function (error) {
        finish('Unable to start ' + command + ' (' + error.code + '), check it is installed and in the path')
    })

    // unlike exit, close only gets emitted after stdout and stderr
    // got read completely
    commandSpawn.on('close', function (code) {

        if (code === 0) {
            finish(null)
        } else {
            finish(command + ' failed (exit code ' + code + '): ' + stderrOutput.trim())
        }

    })

}

class AudioDataAnalyzer {

    constructor() {

        this.detectFormat = false

        this.logMemory = false

    }

    /**
     *
     * printMemory
     *
     * @param {type} options
     *
     * @returns {undefined}
     */
    printMemory(options) {

        if (this.logMemory) {
            const memoryData = process.memoryUsage()
            console.log('rss: ' + memoryData.rss / 1000000 + ', heapTotal: ' + memoryData.heapTotal / 1000000 + ', heapUsed: ' + memoryData.heapUsed / 1000000 + ', options: ' + JSON.stringify(options))
        }

    }

    /**
     *
     * set detect format option
     *
     * @param {boolean|number} detectFormat true to use ffprobe, a number to
     * use it as sample rate, false to use the default sample rate
     * @returns {undefined}
     */
    setDetectFormat(detectFormat) {
        this.detectFormat = detectFormat
    }

    /**
     *
     * get track format using ffprobe (channels, samplerate, ...)
     *
     * @param {type} trackPath
     * @param {type} callback
     * @returns {undefined}
     */
    getFormat(trackPath, callback) {

        if (this.detectFormat !== true) {
            callback(null, {})
            return
        }

        const stdoutChunks = []

        runCommand(
            'ffprobe',
            [
                trackPath,
                '-v',
                'error',
                '-select_streams',
                'a:0',
                '-show_streams',
                '-show_format',
                '-print_format',
                'json'
            ],
            function (chunk) {
                stdoutChunks.push(chunk)
            },
            function (error) {

                if (error) {
                    callback(error)
                    return
                }

                const ffprobeOutput = JSON.parse(Buffer.concat(stdoutChunks).toString())

                // only the first audio stream got selected
                const audioStream = ffprobeOutput.streams[0]

                if (audioStream === undefined) {
                    callback('the file has no audio stream')
                    return
                }

                // create a trackdata object with the informations we need
                callback(null, {
                    duration: ffprobeOutput.format.duration,
                    size: ffprobeOutput.format.size,
                    bitRate: ffprobeOutput.format.bit_rate,
                    sampleRate: audioStream.sample_rate,
                    channels: audioStream.channels
                })

            }
        )

    }

    /**
     *
     * get the peaks of a track, in percent of the loudest peak
     *
     * @param {type} trackPath
     * @param {type} peaksAmountRaw
     * @param {type} callback
     * @returns {undefined}
     */
    getPeaks(trackPath, peaksAmountRaw, callback) {

        const that = this
        const peaksAmount = parseInt(peaksAmountRaw)

        this.printMemory({ file: 'audioDataAnalyzer', step: 'start' })

        this.getFormat(trackPath, function (error, trackData) {

            if (error) {
                callback(error)
                return
            }

            if (Object.keys(trackData).length === 0) {

                if (typeof that.detectFormat === 'number') {
                    trackData.sampleRate = that.detectFormat
                } else {
                    trackData.sampleRate = 44100
                }

                trackData.channels = 1

            }

            const pcmChunks = []

            // get audio pcm as 16bit little endians
            runCommand(
                'ffmpeg',
                [
                    '-v',
                    'error',
                    '-i',
                    trackPath,
                    '-f',
                    's16le',
                    '-ac',
                    trackData.channels,
                    '-acodec',
                    'pcm_s16le',
                    '-ar',
                    trackData.sampleRate,
                    '-y',
                    'pipe:1' // pipe to stdout
                ],
                function (chunk) {
                    pcmChunks.push(chunk)
                },
                function (error) {

                    if (error) {
                        callback(error)
                        return
                    }

                    that.printMemory({ file: 'audioDataAnalyzer', step: 'decoded' })

                    // the raw pcm data is kept as one buffer, an array with
                    // a javascript number for each sample needs a lot more memory
                    const pcm = Buffer.concat(pcmChunks)

                    // each sample is a signed 16 bit integer, so 2 bytes
                    const samplesLength = Math.floor(pcm.length / 2)

                    if (samplesLength === 0) {
                        callback('no output recieved')
                        return
                    }

                    // check if we got enough samples to put at least one
                    // sample into each peak
                    if (samplesLength < peaksAmount) {
                        callback('not enough peaks in this song for a full wave')
                        return
                    }

                    // calculate how much samples we have to put into one peak
                    const samplesCountPerPeak = Math.floor(samplesLength / peaksAmount)
                    const peaks = []

                    let highestPeak = 0

                    // build as much peaks as got requested
                    for (let i = 0; i < peaksAmount; i++) {

                        const start = i * samplesCountPerPeak
                        let samplesSum = 0

                        // merge the samples into a single peak, a negative
                        // sample is as loud as a positive one
                        for (let x = start; x < start + samplesCountPerPeak; x++) {
                            samplesSum += Math.abs(pcm.readInt16LE(x * 2))
                        }

                        peaks.push(samplesSum)

                        // find the highest peak
                        if (samplesSum > highestPeak) {
                            highestPeak = samplesSum
                        }

                    }

                    that.printMemory({ file: 'audioDataAnalyzer', step: 'peaks' })

                    // convert the peaks into percentage values, a silent
                    // track has no highest peak, all its peaks are zero
                    const peaksInPercent = peaks.map(function (peak) {
                        return highestPeak === 0 ? 0 : Math.round((peak / highestPeak) * 100)
                    })

                    callback(null, peaksInPercent)

                }
            )

        })

    }
}

export default AudioDataAnalyzer
