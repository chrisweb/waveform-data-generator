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

/** The file of an exports value, following the conditions, undefined when none matches. */
function exportedFile(value: unknown): string | undefined {
    if (typeof value === 'string') {
        return value
    }
    if (typeof value === 'object' && value !== null) {
        for (const condition of conditions) {
            const file = exportedFile((value as Record<string, unknown>)[condition])
            if (file !== undefined) {
                return file
            }
        }
    }
    return undefined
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
 * package in a node_modules of the current directory or above, whose entry
 * gets found the way import finds it (exports with the import, node and
 * default conditions, then main, then index.js).
 */
function pluginFile(name: string, directory: string): string {
    if (name.startsWith('.') || isAbsolute(name)) {
        const path = resolve(directory, name)
        return existsSync(join(path, 'index.js')) ? join(path, 'index.js') : path
    }
    const packageDirectory = findPackage(name, directory)
    if (packageDirectory === undefined) {
        throw new PluginError(`the plugin ${name} is not installed in ${directory} or in a directory above`)
    }
    const packageJson = JSON.parse(readFileSync(join(packageDirectory, 'package.json'), 'utf8')) as PackageJson
    const exportsValue = packageJson.exports as Record<string, unknown> | string | undefined
    const exported = exportedFile(typeof exportsValue === 'object' && '.' in exportsValue ? exportsValue['.'] : exportsValue)
    return join(packageDirectory, exported ?? packageJson.main ?? 'index.js')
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
