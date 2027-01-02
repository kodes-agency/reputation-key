// What a page's fallback draws is named on its route: the body shape and the header
// lines are values of `staticData.page` (`page-identity`). TypeScript holds each value
// to its own union; this walks the route files the generated tree mounts and holds
// the rules that join two values, or a value to where the route sits.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ts from 'typescript/ast'
import { parseSource } from './parse-source'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()

type NamedPage = Readonly<{
  file: string
  values: ReadonlyMap<string, string | number | boolean>
}>

function generatedRouteModules(): string[] {
  const generated = readFileSync(join(ROOT, 'src', 'routeTree.gen.ts'), 'utf8')
  const imports = generated.matchAll(
    /^import \{ Route as \w+ \} from '\.\/routes\/([^']+)'$/gmu,
  )
  return [...imports].map((match) => match[1] ?? '')
}

function propertyNamed(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.Expression | undefined {
  for (const property of object.properties) {
    if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) {
      if (property.name.text === name) return property.initializer
    }
  }
  return undefined
}

function literalValue(node: ts.Expression): string | number | boolean | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  return undefined
}

/** The page a route names with an object literal in `staticData.page`, if it does. */
function namedPage(module: string): NamedPage | null {
  const base = join('src', 'routes', module)
  const file = [`${base}.tsx`, `${base}.ts`].find((path) => existsSync(join(ROOT, path)))
  if (!file) return null
  const source = parseSource(file, readFileSync(join(ROOT, file), 'utf8'))
  let page: ts.ObjectLiteralExpression | null = null
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      if (
        node.name.text === 'staticData' &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        const found = propertyNamed(node.initializer, 'page')
        if (found && ts.isObjectLiteralExpression(found)) page = found
      }
    }
    node.forEachChild(visit)
  }
  visit(source)
  if (!page) return null
  const values = new Map<string, string | number | boolean>()
  for (const key of ['loading', 'headerLines', 'tier', 'fullBleed']) {
    const initializer = propertyNamed(page, key)
    const value = initializer ? literalValue(initializer) : undefined
    if (value !== undefined) values.set(key, value)
  }
  return { file, values }
}

const PAGES = generatedRouteModules()
  .map(namedPage)
  .filter((page): page is NamedPage => page !== null)

describe('the pages the routes name', () => {
  it('finds the pages the walk is meant to check', () => {
    expect(PAGES.length).toBeGreaterThan(20)
  })

  it('gives the two surface shapes only to a full-bleed page', () => {
    const wrong = PAGES.filter(({ values }) => {
      const shape = values.get('loading')
      return (
        (shape === 'inbox' || shape === 'workspace') && values.get('fullBleed') !== true
      )
    })
    expect(wrong.map((page) => page.file)).toEqual([])
  })

  it('declares the settings pages in the narrow tier of the settings layout', () => {
    const settings = PAGES.filter(({ file }) =>
      /routes\/_authenticated\/settings\/[a-z]+\.tsx$/u.test(file),
    )
    expect(settings.length).toBeGreaterThanOrEqual(8)
    expect(settings.filter(({ values }) => values.get('tier') !== 'narrow')).toEqual([])
  })

  // A line held for a header that draws none moves the page up when it arrives.
  it('holds no line under a title that stands alone', () => {
    const titleOnly = [
      'properties/$propertyId/people.tsx',
      'properties/$propertyId/settings.tsx',
      'settings/index.tsx',
      'settings/reply-voice.tsx',
    ].map((page) => join('src', 'routes', '_authenticated', page))
    const held = PAGES.filter(({ file }) => titleOnly.includes(file)).map(
      ({ file, values }) => [file, values.get('headerLines')],
    )
    expect(held.sort()).toEqual(titleOnly.map((file) => [file, 0]))
  })
})
