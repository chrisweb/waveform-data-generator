import { createServer } from 'http'
import { readFile } from 'fs'
import { getWaveData } from './library/waveformData.js'
import { marked } from 'marked'

// relative to this file, so that the server can get started from any directory
const readmeUrl = new URL('../README.md', import.meta.url)

const respond = function respondFunction(response, statusCode, contentType, body) {
    response.writeHead(statusCode, { 'Content-Type': contentType })
    response.end(body)
}

/**
 *
 * create a new nodejs server that handles incoming requests
 *
 * @returns {import('http').Server}
 */
const createWaveformServer = function createWaveformServerFunction() {

    return createServer(function (request, response) {

        // the host is not used, it is only needed to parse the path and query
        const url = new URL(request.url, 'http://localhost')
        const queryObject = Object.fromEntries(url.searchParams)

        // handle the "routes"
        switch (url.pathname) {
            case '/':

                readFile(readmeUrl, 'utf-8', function (error, document) {

                    if (error) {
                        // the main page could not be found return a page not
                        // found message
                        respond(response, 404, 'text/html', 'page not found')
                        return
                    }

                    // send the readme as main html page to the client
                    respond(response, 200, 'text/html', marked(document))

                })

                break
            case '/getwavedata':

                getWaveData(queryObject, function (error, peaks) {

                    if (error) {
                        // fail, send the error to the client
                        respond(response, 500, 'application/json', JSON.stringify({ error: String(error) }))
                        return
                    }

                    // success, send the track peaks to the client
                    respond(response, 200, 'application/json', JSON.stringify({ peaks }))

                })

                break
            default:
                respond(response, 404, 'text/html', 'page not found')

        }

    })

}

export { createWaveformServer }
