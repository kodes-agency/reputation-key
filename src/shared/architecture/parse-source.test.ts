import { describe, expect, it } from 'vitest'
import * as ts from '@typescript/native/ast'
import { parseSource } from './parse-source'

const body = 'const q = { queryKey: 1, queryFn: 2 }\n'

function propertyNames(file: ts.SourceFile): string[] {
  const names: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node)) names.push(node.name.getText(file))
    node.forEachChild(visit)
  }
  visit(file)
  return names
}

describe('parseSource', () => {
  it('reads the same names with or without a leading byte order mark', () => {
    const plain = parseSource('a.ts', body)
    const marked = parseSource('a.ts', `\uFEFF${body}`)

    expect(propertyNames(plain)).toEqual(['queryKey', 'queryFn'])
    expect(propertyNames(marked)).toEqual(['queryKey', 'queryFn'])
    expect(marked.text.length).toBe(body.length + 1)
  })
})
