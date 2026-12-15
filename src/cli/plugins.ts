import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDecoderPlugin } from '../generate.js'
import type { DecoderPlugin } from '../types.js'

/** A plugin that can not be loaded: a usage error of the command line. */
export class PluginError extends Error {}

interface PackageJson {
    exports?: unknown
    main?: string
}

// the conditions import uses in node.js, in this order
const conditions = ['import', 'node', 'default']

/** The file of an exports target: a path, a list of targets, or conditions; undefined when none matches. */
function conditionalFile(target: unknown): string | undefined {
    if (typeof target === 'string') {
        return target
    }
    if (Array.isArray(target)) {
        for (const item of target) {
            const file = conditionalFile(item)
            if (file !== undefined) {
                return file
            }
        }
        return undefined
    }
    if (typeof target === 'object' && target !== null) {
        for (const condition of conditions) {
            const file = conditionalFile((target as Record<string, unknown>)[condition])
            if (file !== undefined) {
                return file
            }
        }
    }
    return undefined
}

/** The file exports gives for a subpath ('.' or './sub'), with * patterns: the longest prefix wins. */
function exportedFile(exportsValue: unknown, subpath: string): string | undefined {
    const map = exportsValue as Record<string, unknown>
    const hasSubpaths = typeof exportsValue === 'object' && exportsValue !== null && !Array.isArray(exportsValue) && Object.keys(map).some(key => key.startsWith('.'))
    if (!hasSubpaths) {
        // the exports are the entry of the package itself
        return subpath === '.' ? conditionalFile(exportsValue) : undefined
    }
    if (subpath in map) {
        return conditionalFile(map[subpath])
    }
    let best: { prefix: string, file: string | undefined } | undefined
    for (const [key, target] of Object.entries(map)) {
        const star = key.indexOf('*')
        const prefix = key.slice(0, star)
        const suffix = key.slice(star + 1)
        if (star >= 0 && subpath.length >= key.length - 1 && subpath.startsWith(prefix) && subpath.endsWith(suffix) && prefix.length > (best?.prefix.length ?? -1)) {
            const match = subpath.slice(prefix.length, subpath.length - suffix.length)
            best = { prefix, file: conditionalFile(target)?.replaceAll('*', match) }
        }
    }
    return best?.file
}

/** The package and the subpath of a specifier: @scope/name/sub has the package @scope/name and the subpath ./sub. */
function splitSpecifier(specifier: string): { packageName: string, subpath: string } {
    const parts = specifier.split('/')
    const nameLength = specifier.startsWith('@') ? 2 : 1
    const rest = parts.slice(nameLength).join('/')
    return { packageName: parts.slice(0, nameLength).join('/'), subpath: rest === '' ? '.' : `./${rest}` }
}

/** Finds node_modules/<name> in the directory or in one of its parents. */
function findPackage(name: string, directory: string): string | undefined {
    const candidate = join(directory, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) {
        return candidate
    }
    const parent = dirname(directory)
    return parent === directory ? undefined : findPackage(name, parent)
}

/**
 * The file of a plugin: a path (relative to the current directory), or a
 * package, or a file of a package, in a node_modules of the current
 * directory or above, found the way import finds it: exports with the
 * import, node and default conditions; without exports main, index.js, or
 * the path of the file in the package.
 */
function pluginFile(name: string, directory: string): string {
    if (name.startsWith('.') || isAbsolute(name)) {
        const path = resolve(directory, name)
        return existsSync(join(path, 'index.js')) ? join(path, 'index.js') : path
    }
    const { packageName, subpath } = splitSpecifier(name)
    const packageDirectory = findPackage(packageName, directory)
    if (packageDirectory === undefined) {
        throw new PluginError(`the plugin ${name} is not installed in ${directory} or in a directory above`)
    }
    const packageJson = JSON.parse(readFileSync(join(packageDirectory, 'package.json'), 'utf8')) as PackageJson
    if (packageJson.exports === undefined) {
        return join(packageDirectory, subpath === '.' ? packageJson.main ?? 'index.js' : subpath)
    }
    const file = exportedFile(packageJson.exports, subpath)
    if (file === undefined) {
        throw new PluginError(`the package ${packageName} exports nothing for import at ${subpath}`)
    }
    return join(packageDirectory, file)
}

/** Loads a decoder plugin: its default export is a plugin, or a function that returns one. */
export async function loadPlugin(name: string, directory: string): Promise<DecoderPlugin> {
    let module: { default?: unknown }
    try {
        module = await import(pathToFileURL(pluginFile(name, directory)).href) as { default?: unknown }
    } catch (error) {
        throw new PluginError(`the plugin ${name} could not be loaded: ${String(error)}`, { cause: error })
    }
    const exported = module.default
    const plugin: unknown = typeof exported === 'function' ? (exported as () => unknown)() : exported
    if (!isDecoderPlugin(plugin)) {
        throw new PluginError(`the default export of the plugin ${name} is no decoder plugin`)
    }
    return plugin
}
