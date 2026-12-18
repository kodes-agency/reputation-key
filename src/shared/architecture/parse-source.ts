// Parse TypeScript source with the TypeScript 7 compiler.
//
// TypeScript 7 is a native program. Its JavaScript API talks to one compiler
// process over a pipe: this module starts it on first use and keeps it for the
// life of the Node process, which an open compiler does not keep alive. A
// parsed tree is copied whole into this process, so its remote lease is
// released at once and the tree stays readable.

import type { ScriptKind, SourceFile } from '@typescript/native/ast'
import { API } from '@typescript/native/sync'

const BYTE_ORDER_MARK = 0xfeff

let shared: API | undefined

/** The compiler process this Node process shares, started on first use. */
export function typescriptApi(): API {
  shared ??= new API()
  return shared
}

/**
 * Parses `text` as the file `fileName`, with parent links set. The extension
 * picks the dialect (`.tsx` and `.jsx` parse JSX, `.ts` does not) unless
 * `scriptKind` names one.
 */
export function parseSource(
  fileName: string,
  text: string,
  scriptKind?: ScriptKind,
): SourceFile {
  // The compiler drops a leading byte order mark, which shifts every offset
  // by one and cuts the last character off each name. A space keeps them.
  const aligned = text.charCodeAt(0) === BYTE_ORDER_MARK ? ` ${text.slice(1)}` : text
  const lease = typescriptApi().createSourceFile(fileName, aligned, { scriptKind })
  const { sourceFile } = lease
  lease.dispose()
  return sourceFile
}
