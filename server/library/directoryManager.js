import { exists as _exists, mkdir } from 'fs'

class DirectoryManager {

    /**
     *
     * check if the directory exists
     *
     * @param {type} directory
     * @param {type} callback called with (null, true or false)
     * @returns {undefined}
     */
    exists(directory, callback) {

        _exists(directory, function (exists) {
            callback(null, exists)
        })

    }

    /**
     *
     * create a new directory, with the default permissions
     *
     * @param {type} directory
     * @param {type} callback
     * @returns {undefined}
     */
    create(directory, callback) {

        mkdir(directory, callback)

    }
}

export default DirectoryManager
