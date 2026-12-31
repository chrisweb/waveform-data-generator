// a plugin whose copy of the package is from a later version, with a fault
// this version does not know
import { DecodeFailedError } from 'waveform-data-generator'

export default {
    name: 'future',
    canDecode: () => true,
    // eslint-disable-next-line require-yield
    decode: async function* () {
        await Promise.resolve()
        throw Object.assign(new DecodeFailedError('future', 'a fault of the future'), { fault: 'unheard of' })
    },
}
