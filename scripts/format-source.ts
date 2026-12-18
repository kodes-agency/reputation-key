import { basename, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { format, type FormatConfig } from 'oxfmt'

const CONFIG_URL = pathToFileURL(resolve(import.meta.dirname, '../oxfmt.config.ts')).href

let style: Promise<FormatConfig> | undefined

/**
 * The repository style from `oxfmt.config.ts`, without its ignore list (the caller
 * picks the file). The root config sits outside the architecture graph, so it is
 * loaded by URL, and only when something is formatted.
 */
function loadStyle(): Promise<FormatConfig> {
  style ??= import(CONFIG_URL).then((loaded: { default: FormatConfig }) => ({
    ...loaded.default,
    ignorePatterns: [],
  }))
  return style
}

/** Format generated source with the repository style in `oxfmt.config.ts`. */
export async function formatSource(path: string, source: string): Promise<string> {
  const { code, errors } = await format(basename(path), source, await loadStyle())
  if (errors.length > 0) {
    throw new Error(
      `oxfmt could not format ${path}: ${errors.map((error) => error.message).join('; ')}`,
    )
  }
  return code
}
