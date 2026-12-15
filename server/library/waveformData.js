import AudioDataAnalyzer from './audioDataAnalyzer.js'
import FileDownloader from './fileDownloader.js'
import DirectoryManager from './directoryManager.js'
import FileManager from './fileManager.js'

/**
 *
 * the detectFormat parameter is a string when it comes from the cli or
 * from an url: "true" to use ffprobe, "sr=22050" to use that sample rate,
 * anything else to use the default sample rate (44100)
 *
 * @param {type} detectFormat
 * @returns {boolean|number}
 */
const parseDetectFormat = function parseDetectFormatFunction(detectFormat) {

    const value = String(detectFormat).toLowerCase()

    if (value === 'true') {
        return true
    }

    if (value.startsWith('sr=')) {
        return parseInt(value.substring(3))
    }

    return false

}

const queryObjectToOptions = function queryObjectToOptionsFunction(queryObject) {

    const options = {
        trackId: queryObject.trackId,
        trackFormat: (queryObject.trackFormat || 'ogg').toLowerCase(),
        peaksAmount: parseInt(queryObject.peaksAmount || 200),
        method: 'GET',
        serverDirectory: queryObject.serverDirectory || './downloads',
        service: (queryObject.service || 'jamendo').toLowerCase(),
        detectFormat: parseDetectFormat(queryObject.detectFormat)
    }

    options.fileName = options.trackId + '.' + options.trackFormat

    return options

}

/**
 *
 * @param {type} options
 * @returns {string|null} the problem with the options, null if there is none
 */
const validateOptions = function validateOptionsFunction(options) {

    if (options.trackId === undefined) {
        return 'please specify at least a trackId'
    }

    // NaN is not greater than 0 either
    if (!(options.peaksAmount > 0)) {
        return 'peaksAmount has to be a positive integer'
    }

    return null

}

const analyzeAudio = function analyzeAudioFunction(filePath, options, callback) {

    // initialize the audioAnalyzer
    const audioDataAnalyzer = new AudioDataAnalyzer()

    audioDataAnalyzer.setDetectFormat(options.detectFormat)

    // analyze the track using ffmpeg
    audioDataAnalyzer.getPeaks(filePath, options.peaksAmount, callback)

}

/**
 *
 * get the wave data for a given trackId from a file on a remote server
 *
 * @param {type} queryObject
 * @param {type} callback
 * @returns {undefined}
 */
const getRemoteWaveData = function getRemoteWaveDataFunction(queryObject, callback) {

    // track options
    const options = queryObjectToOptions(queryObject)
    const optionsError = validateOptions(options)

    if (optionsError) {
        callback(optionsError)
        return
    }

    // service options
    switch (options.service) {

        case 'jamendo':
        default:

            // track format
            switch (options.trackFormat) {
                case 'ogg':
                    // format code seems to have changed (as of 31.12.2022)
                    //options.formatCode = 'ogg1'
                    options.formatCode = 'ogg'
                    break
                default:
                    options.formatCode = 'mp31'
                    // there also seems to be another format called mp32 but files seem to be identical
                    // example: https://prod-1.storage.jamendo.com/download/track/1886257/mp32/
                    //options.formatCode = 'mp32'
            }

            // old server seems to be gone (as of 31.12.2022)
            //options.remoteHost = 'storage-new.newjamendo.com'
            // new download server:
            options.remoteHost = 'prod-1.storage.jamendo.com'
            options.remotePath = '/download/track/' + options.trackId + '/' + options.formatCode

    }

    // initialize the track downloader
    const fileDownloader = new FileDownloader()

    // download the track and write it on the disc of it does not already exist
    fileDownloader.writeToDisc(options, function writeFileCallback(error, filePath) {

        // if there was no error downloading and writing the track
        if (!error) {
            analyzeAudio(filePath, options, callback)
        } else {
            callback(error)
        }

    })

}

/**
 *
 * get the wave data for a given trackId from a local file
 *
 * @param {type} queryObject
 * @param {type} callback
 * @returns {undefined}
 */
const getLocalWaveData = function getLocalWaveDataFunction(queryObject, callback) {

    // track options
    const options = queryObjectToOptions(queryObject)
    const optionsError = validateOptions(options)

    if (optionsError) {
        callback(optionsError)
        return
    }

    const directoryManager = new DirectoryManager()

    directoryManager.exists(options.serverDirectory, function directoryExistsCallback(error, exists) {

        if (!exists) {
            callback('the server directory does not exist')
            return
        }

        const fileManager = new FileManager()

        const filePath = options.serverDirectory + '/' + options.fileName

        // check if the file exists
        fileManager.exists(filePath, function fileExistsCallback(error, exists) {

            if (!exists) {
                callback('the file does not exist')
            } else {
                analyzeAudio(filePath, options, callback)
            }

        })

    })

}

/**
 *
 * get the wave data from a local file for the service "local", else
 * download the track from the service
 *
 * @param {type} queryObject
 * @param {type} callback
 * @returns {undefined}
 */
const getWaveData = function getWaveDataFunction(queryObject, callback) {

    if (queryObjectToOptions(queryObject).service === 'local') {
        getLocalWaveData(queryObject, callback)
    } else {
        getRemoteWaveData(queryObject, callback)
    }

}

export { getWaveData, getRemoteWaveData, getLocalWaveData }
