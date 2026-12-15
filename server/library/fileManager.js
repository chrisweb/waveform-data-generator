import { exists as _exists } from 'fs'

/**
 *
 * file manager
 *
 * @returns {fileManagerConstructor}
 */
class FileManager {

    /**
     *
     * check if the file exists
     *
     * @param {type} file
     * @param {type} callback called with (null, true or false)
     * @returns {undefined}
     */
    exists(file, callback) {

        _exists(file, function (exists) {
            callback(null, exists)
        })

    }
}

export default FileManager
