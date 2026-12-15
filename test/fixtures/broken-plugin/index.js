// a plugin with a bug: its default export is a function that throws
export default function brokenPlugin() {
    throw new Error('the broken plugin failed')
}
