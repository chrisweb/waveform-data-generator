// a plugin with a bug: its decode throws an error that is none of the package
export default {
    name: 'throwing',
    canDecode: () => true,
    // eslint-disable-next-line require-yield
    decode: async function* () {
        await Promise.resolve()
        throw new Error('a bug in the plugin')
    },
}
