// a decoder plugin for the cli tests: its default export is a function
// that returns the plugin, it decodes everything into the same 5 samples
export default function fixedPlugin() {
    return {
        name: 'fixed',
        canDecode: () => true,
        decode: async function* () {
            yield await Promise.resolve({ channelData: [Float32Array.from([0.1, 0.2, 0.3, 0.4, 0.5])], sampleRate: 5 })
        },
    }
}
