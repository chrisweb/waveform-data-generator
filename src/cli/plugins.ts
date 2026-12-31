import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { errorMessage } from '../errors.js'
import { isDecoderPlugin } from '../generate.js'
import type { DecoderPlugin } from '../types.js'

/** A plugin that can not be loaded: a usage error of the command line. */
export class PluginError extends Error {}

interface PackageJson {
    name?: string
    exports?: unknown
}

// the conditions of import in node.js
const conditions = new Set(['import', 'node', 'default'])

/**
 * The file of an exports target: a path, a list of targets, or conditions
 * (the first one of the package that matches counts). null means not
 * exported, undefined that nothing matches.
 */
function conditionalFile(target: unknown): string | null | undefined {
    if (typeof target === 'string' || target === null) {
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
    if (typeof target === 'object') {
        for (const [condition, value] of Object.entries(target as Record<string, unknown>)) {
            const file = conditions.has(condition) ? conditionalFile(value) : undefined
            if (file !== undefined) {
                return file
            }
        }
    }
    return undefined
}

/**
 * The file exports gives for a subpath ('.' or './sub'). A pattern matches
 * at least one character with its *; the longest prefix wins, then the
 * longest key.
 */
function exportedFile(exportsValue: unknown, subpath: string): string | null | undefined {
    const map = exportsValue as Record<string, unknown>
    const hasSubpaths = typeof exportsValue === 'object' && exportsValue !== null && !Array.isArray(exportsValue) && Object.keys(map).some(key => key.startsWith('.'))
    if (!hasSubpaths) {
        // the exports are the entry of the package itself
        return subpath === '.' ? conditionalFile(exportsValue) : undefined
    }
    if (subpath in map) {
        return conditionalFile(map[subpath])
    }
    let best: { key: string, prefix: string, file: string | null | undefined } | undefined
    for (const [key, target] of Object.entries(map)) {
        const star = key.indexOf('*')
        const prefix = key.slice(0, star)
        const suffix = key.slice(star + 1)
        const better = best === undefined || prefix.length > best.prefix.length || (prefix.length === best.prefix.length && key.length > best.key.length)
        if (star >= 0 && subpath.length >= key.length && subpath.startsWith(prefix) && subpath.endsWith(suffix) && better) {
            const match = subpath.slice(prefix.length, subpath.length - suffix.length)
            const file = conditionalFile(target)
            best = { key, prefix, file: typeof file === 'string' ? file.replaceAll('*', match) : file }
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

/** A package.json on the way to a plugin, one that can not be read is an invalid usage. */
function readPackageJson(packageDirectory: string): PackageJson {
    const path = join(packageDirectory, 'package.json')
    let packageJson: unknown
    try {
        packageJson = JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
        throw new PluginError(`${path} can not be read: ${errorMessage(error)}`, { cause: error })
    }
    if (typeof packageJson !== 'object' || packageJson === null) {
        throw new PluginError(`${path} is no package.json: it has no object`)
    }
    return packageJson
}

/** The directory and the directories above it, nearest first. */
function directoriesUp(directory: string): string[] {
    const parent = dirname(directory)
    return parent === directory ? [directory] : [directory, ...directoriesUp(parent)]
}

/**
 * The package with exports that import finds for the name: the package the
 * directory belongs to (the nearest package.json) when it has that name, a
 * package can refer to itself; else node_modules/<name> in the directory
 * or above.
 */
function findPackageWithExports(name: string, directory: string): { packageDirectory: string, exportsValue: unknown } | undefined {
    const directories = directoriesUp(directory)
    const scope = directories.filter(up => existsSync(join(up, 'package.json'))).slice(0, 1)
    const [packageDirectory] = [
        ...scope.filter(up => readPackageJson(up).name === name),
        ...directories.map(up => join(up, 'node_modules', name)).filter(up => existsSync(join(up, 'package.json'))),
    ]
    if (packageDirectory === undefined) {
        return undefined
    }
    const { exports: exportsValue } = readPackageJson(packageDirectory)
    return exportsValue === undefined ? undefined : { packageDirectory, exportsValue }
}

/**
 * The file of a plugin. A package with exports gets resolved like import
 * does, with the import, node and default conditions, so that packages
 * that only have an import condition work. Everything else like
 * require.resolve: paths (without extension, directories with a main),
 * packages without exports (main without extension), NODE_PATH.
 */
function pluginFile(name: string, directory: string): string {
    if (!name.startsWith('.') && !isAbsolute(name)) {
        const { packageName, subpath } = splitSpecifier(name)
        const found = findPackageWithExports(packageName, directory)
        if (found !== undefined) {
            const file = exportedFile(found.exportsValue, subpath)
            if (typeof file !== 'string') {
                throw new PluginError(`the package ${packageName} exports nothing for import at ${subpath}`)
            }
            return join(found.packageDirectory, file)
        }
    }
    const require = createRequire(join(directory, 'index.js'))
    try {
        return require.resolve(name.startsWith('.') ? resolve(directory, name) : name)
    } catch (error) {
        throw new PluginError(`the plugin ${name} can not be found from ${directory}: ${String(error)}`, { cause: error })
    }
}

/** Loads a decoder plugin: its default export is a plugin, or a function that returns one. */
export async function loadPlugin(name: string, directory: string): Promise<DecoderPlugin> {
    const file = pluginFile(name, directory)
    let module: { default?: unknown }
    try {
        module = await import(pathToFileURL(file).href) as { default?: unknown }
    } catch (error) {
        throw new PluginError(`the plugin ${name} could not be loaded: ${String(error)}`, { cause: error })
    }
    const exported = module.default
    const plugin = typeof exported === 'function' ? (exported as () => unknown)() : exported
    if (!isDecoderPlugin(plugin)) {
        throw new PluginError(`the default export of the plugin ${name} is no decoder plugin`)
    }
    return plugin
}
