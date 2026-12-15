import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { createPeaksServer } from './server.ts'

// the demo directory of the repository
const audioDirectory = fileURLToPath(new URL('../../../demo/', import.meta.url))
const port = Number(process.env.PORT ?? 35000)
const hostname = process.env.HOSTNAME ?? '127.0.0.1'

const server = createPeaksServer({ audioDirectory })

server.listen(port, hostname, () => {
    // the actual port, PORT=0 lets the system choose a free one
    const { port: actualPort } = server.address() as AddressInfo
    console.log(`the example server listens on http://${hostname}:${String(actualPort)}`)
})
