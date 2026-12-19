// a plugin with its own copy of the package: it imports the package itself
// (its build in dist), another module than the code the tests run, so its
// errors are no instances of the classes of the code under test
import { DecodeFailedError } from 'waveform-data-generator'

export default {
    name: 'copy',
    canDecode: () => true,
    // eslint-disable-next-line require-yield
    decode: async function* () {
        await Promise.resolve()
        throw new DecodeFailedError('copy', 'damaged')
    },
}
