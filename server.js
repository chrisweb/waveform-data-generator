import { createWaveformServer } from './server/bootstrap.js'

const serverPort = process.env.PORT || 35000
const serverIp = process.env.HOSTNAME || '127.0.0.1'

const server = createWaveformServer()

server.listen(serverPort, serverIp, function () {
    // the actual port, PORT=0 lets the system choose a free one
    console.log('server is listening, ip: ' + serverIp + ', port: ' + server.address().port)
})
