import { createWriteStream, unlink } from 'fs'
import { request } from 'https'
import { pipeline } from 'stream'
import DirectoryManager from './directoryManager.js'
import FileManager from './fileManager.js'

class FileDownloader {

    /**
     *
     * fetches a file from a remote server and writes it into a folder on disc
     *
     * @param {type} options
     * @param {type} callback
     * @returns {undefined}
     */
    writeToDisc(options, callback) {

        const directoryManager = new DirectoryManager()

        const that = this

        // check if the temporary tracks directory already exists
        directoryManager.exists(options.serverDirectory, function directoryExistsCallback(error, exists) {

            if (exists) {
                // download the the track and store it on disc
                that.downloadIfNotExists(options, callback)
                return
            }

            // create a new directory
            directoryManager.create(options.serverDirectory, function createDirectoryCallback(error) {

                if (error) {
                    callback(error)
                    return
                }

                // download the the track and store it on disc
                that.downloadIfNotExists(options, callback)

            })

        })

    }

    /**
     *
     * donwloads a track if does not already exist on disc
     *
     * @param {type} options
     * @param {type} callback
     * @returns {undefined}
     */
    downloadIfNotExists(options, callback) {

        const fileManager = new FileManager()
        const filePath = options.serverDirectory + '/' + options.fileName
        const that = this

        // check if the file already exists
        fileManager.exists(filePath, function fileExistsCallback(error, exists) {

            if (exists) {
                callback(null, filePath)
            } else {
                // download the file and store it in the temporary directory
                that.downloadFile(options, callback)
            }

        })

    }

    /**
     *
     * download a file
     *
     * @param {type} downloadOptions
     * @param {type} callback
     * @returns {undefined}
     */
    downloadFile(downloadOptions, callback) {

        // the file path on the server
        const serverFilePath = downloadOptions.serverDirectory + '/' + downloadOptions.fileName

        const requestOptions = {
            hostname: downloadOptions.remoteHost,
            port: 443,
            path: downloadOptions.remotePath,
            method: downloadOptions.method
        }

        // request the file from remote server
        const httpRequest = request(requestOptions, function (httpResponse) {

            if (httpResponse.statusCode !== 200) {
                // the body is an error page, not the track, discard it
                httpResponse.resume()
                callback('the download of ' + downloadOptions.remotePath + ' failed, the server responded with the status ' + httpResponse.statusCode)
                return
            }

            // pipeline closes both streams, also when one of them fails, and
            // only calls back once the file is completely written
            pipeline(httpResponse, createWriteStream(serverFilePath), function (error) {

                if (error) {
                    // remove what got written so far, else the incomplete
                    // file would get used as if it was the track
                    unlink(serverFilePath, function () {
                        callback(error)
                    })
                    return
                }

                callback(null, serverFilePath)

            })

        })

        // the request to the remote server failed
        httpRequest.on('error', function (error) {
            callback(error)
        })

        httpRequest.end()

    }
}

export default FileDownloader
