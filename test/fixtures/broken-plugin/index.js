// a plugin with a bug, its default export is the plugin object itself
export default {
    name: 'broken',
    canDecode: () => {
        throw new Error('the broken plugin failed')
    },
    decode: () => [],
}
