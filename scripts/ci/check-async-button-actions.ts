// Async Button actions use the pending contract.
//
// WHAT. Type-checks the repository once and finds every JSX element whose
// props take `pending` (Button, IconButton, LoadMoreButton, ...) and whose
// `onClick` returns a promise, but that is not given `pending`. Such a button
// stays clickable while its action runs, shows no spinner and cannot say what
// it is doing; a second click starts a second action.
//
// WHY A SCRIPT, NOT LINT. `@typescript-eslint/no-misused-promises` with
// `checksVoidReturn.attributes` is not available without type-aware lint, and
// would need type-aware linting of the whole tree
// (about 90 s), and flags every promise-returning attribute, not only buttons:
// `navigate()` on a menu item and `onNavigate` props are hits that need
// no pending state. Matching the element against the `pending` prop in its own
// type has no such false positives.
//
// SCOPE. Production source in `src/`. Tests, stories and test fixtures are
// exempt. An element with a spread attribute or `asChild` is skipped: the
// first may carry `pending`, and Button draws no pending state with the second
// (the caller owns it). A handler that starts the work and returns nothing
// (`() => void run()`) passes; the contract is for work the button waits on.
//
// COST. One program build on the TypeScript 7 compiler: about 2 s.
//
// FIXING A HIT. Pass `pending` from the action's state, as
// `src/components/ui/button.tsx` documents, usually `useAction`'s `isPending`
// or a mutation's `isPending`.

import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as ts from '@typescript/native/ast'
import {
  type Checker,
  type CompilerOptions,
  type Diagnostic,
  flattenDiagnosticMessage,
  isUnionType,
  type ParsedCommandLine,
  SignatureKind,
  type Type,
} from '@typescript/native/sync'
import { typescriptApi } from '#/shared/architecture/parse-source'
import { INVOKED_TYPESCRIPT_PROJECTS } from './check-typescript-project-coverage'
import { isEntryPoint } from './entry-point'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const PENDING = 'pending'
const HANDLER = 'onClick'
const NOT_PRODUCTION =
  /\.(?:test|stories)\.tsx?$|\.test-fixtures\.tsx?$|(?:^|\/)__fixtures__\//

export type AsyncActionHit = Readonly<{ file: string; line: number; tag: string }>

export type ProgramInput = Readonly<{
  root: string
  rootNames: readonly string[]
  options: CompilerOptions
}>

/** Supplies the compiler options; every other invoked project extends it. */
const BASE_PROJECT = 'tsconfig.json'

function flatten(diagnostics: readonly Diagnostic[]): string {
  return diagnostics
    .map((diagnostic) => flattenDiagnosticMessage(diagnostic, ' '))
    .join('; ')
}

function parseProject(root: string, project: string): ParsedCommandLine {
  const configPath = resolve(root, project)
  const api = typescriptApi()
  const loaded = api.readConfigFile(configPath)
  if (loaded.error) throw new Error(`${project}: ${flatten([loaded.error])}`)
  const parsed = api.parseJsonConfigFileContent(loaded.config, {
    configFileName: configPath,
  })
  if (parsed.errors.length > 0) throw new Error(`${project}: ${flatten(parsed.errors)}`)
  return parsed
}

/** One program over every invoked project's files, with the base project's options. */
export function loadRepositoryProgram(root: string): ProgramInput {
  const projects = new Map(
    INVOKED_TYPESCRIPT_PROJECTS.map((project) => [project, parseProject(root, project)]),
  )
  const base = projects.get(BASE_PROJECT)
  if (!base) throw new Error(`${BASE_PROJECT} is not an invoked TypeScript project`)
  return {
    root,
    rootNames: [...new Set([...projects.values()].flatMap((parsed) => parsed.fileNames))],
    options: base.options,
  }
}

function isPromiseLike(type: Type): boolean {
  return isUnionType(type)
    ? type.getTypes().some(isPromiseLike)
    : type.getProperty('then') !== undefined
}

function returnsPromise(checker: Checker, node: ts.Node): boolean {
  const type = checker.getTypeAtLocation(node)
  return checker
    .getSignaturesOfType(type, SignatureKind.Call)
    .some((signature) => isPromiseLike(signature.getReturnType()))
}

function propsAccept(checker: Checker, tag: ts.JsxTagNameExpression): boolean {
  const [signature] = checker.getSignaturesOfType(
    checker.getTypeAtLocation(tag),
    SignatureKind.Call,
  )
  const props = signature?.getParameters()[0]
  if (!props) return false
  const type = checker.getTypeOfSymbolAtLocation(props, tag)
  return type.getProperty(PENDING) !== undefined
}

function attribute(
  element: ts.JsxOpeningLikeElement,
  name: string,
): ts.JsxAttribute | undefined {
  return element.attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name,
  )
}

function isUnchecked(element: ts.JsxOpeningLikeElement): boolean {
  return (
    element.attributes.properties.some(ts.isJsxSpreadAttribute) ||
    attribute(element, 'asChild') !== undefined ||
    attribute(element, PENDING) !== undefined
  )
}

function handlerOf(element: ts.JsxOpeningLikeElement): ts.Expression | undefined {
  const initializer = attribute(element, HANDLER)?.initializer
  return initializer && ts.isJsxExpression(initializer)
    ? initializer.expression
    : undefined
}

function hitsIn(
  checker: Checker,
  file: ts.SourceFile,
  path: string,
): readonly AsyncActionHit[] {
  const hits: AsyncActionHit[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const handler = handlerOf(node)
      if (
        handler &&
        !isUnchecked(node) &&
        propsAccept(checker, node.tagName) &&
        returnsPromise(checker, handler)
      ) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
        hits.push({ file: path, line: line + 1, tag: node.tagName.getText(file) })
      }
    }
    node.forEachChild(visit)
  }
  visit(file)
  return hits
}

/** Every async action on a pending-capable element that does not pass `pending`. */
export function findAsyncActionsWithoutPending(
  input: ProgramInput,
): readonly AsyncActionHit[] {
  const program = typescriptApi().createProgram(input.rootNames, {
    ...input.options,
    noEmit: true,
  })
  try {
    const { checker } = program.getProject()
    return program
      .getSourceFileNames()
      .flatMap((fileName) => {
        const path = relative(input.root, fileName)
        const inScope =
          path.startsWith('src/') && path.endsWith('.tsx') && !NOT_PRODUCTION.test(path)
        const file = inScope ? program.getSourceFile(fileName) : undefined
        return file ? hitsIn(checker, file, path) : []
      })
      .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
  } finally {
    program.dispose()
  }
}

function main(): number {
  const hits = findAsyncActionsWithoutPending(loadRepositoryProgram(resolve(ROOT)))
  if (hits.length === 0) {
    console.log('async-button-actions: every async action passes `pending`')
    return 0
  }
  console.error(
    `async-button-actions: ${hits.length} async action(s) without \`pending\`\n\n` +
      hits.map(({ file, line, tag }) => `  ${file}:${line}  <${tag}>`).join('\n') +
      "\n\nPass `pending` from the action's state (`useAction`, a mutation's `isPending`),\n" +
      'as src/components/ui/button.tsx documents. See docs/standards.md.',
  )
  return 1
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = main()
}
