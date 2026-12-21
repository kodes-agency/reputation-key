import { describe, expect, it } from 'vitest'
import {
  applyTextEdits,
  codePoints,
  findOccurrences,
  mapRange,
  mapText,
  mergeRanges,
} from './detail-text-mapping.server'

const slice = (text: string, range: { start: number; end: number }) =>
  codePoints(text).slice(range.start, range.end).join('')

describe('mapText', () => {
  it('keeps every character of an unchanged text', () => {
    const mapping = mapText(codePoints('Maya'), codePoints('Maya'))
    expect([...mapping.oldToNew]).toEqual([0, 1, 2, 3])
    expect(mapping.hunks).toEqual([])
  })

  it('prefers an equal character, then deletion, so the first of two duplicates survives', () => {
    const mapping = mapText(codePoints('aa'), codePoints('a'))
    expect([...mapping.oldToNew]).toEqual([0, -1])
    expect(mapping.hunks).toEqual([{ oldStart: 1, oldEnd: 2, newStart: 1, newEnd: 1 }])
  })

  it('records a replacement as one hunk with its deleted and inserted spans', () => {
    const mapping = mapText(codePoints('Hi Maya!'), codePoints('Hi Mia!'))
    expect(mapping.hunks).toEqual([{ oldStart: 4, oldEnd: 6, newStart: 4, newEnd: 5 }])
  })

  it('measures positions in code points, not UTF-16 units', () => {
    const mapping = mapText(codePoints('😀 Maya'), codePoints('😀😀 Maya'))
    expect(mapping.hunks).toEqual([{ oldStart: 1, oldEnd: 1, newStart: 1, newEnd: 2 }])
    expect([...mapping.oldToNew]).toEqual([0, 2, 3, 4, 5, 6])
  })

  it('is deterministic for a full rewrite at the reply size limit', () => {
    const before = codePoints('a'.repeat(4096))
    const after = codePoints('b'.repeat(4096))
    const mapping = mapText(before, after)
    expect(mapping.hunks).toEqual([
      { oldStart: 0, oldEnd: 4096, newStart: 0, newEnd: 4096 },
    ])
  })

  it('refuses a text longer than the reply size limit', () => {
    expect(() => mapText(codePoints('a'.repeat(4097)), codePoints(''))).toThrow(
      RangeError,
    )
  })
})

describe('mapRange', () => {
  const block = { start: 12, end: 33 }
  const before = 'Thanks!\n\n— \nMaya, General Manager'
  it('reports an untouched range as intact at its shifted position', () => {
    const after = `Thank you!\n\n— \nMaya, General Manager`
    const result = mapRange(mapText(codePoints(before), codePoints(after)), block)
    expect(result.intact).toBe(true)
    expect(result.survivors.map((r) => slice(after, r))).toEqual([
      'Maya, General Manager',
    ])
    expect(result.absorbed).toEqual([])
  })

  it('carries the surviving spans of a partial deletion', () => {
    const after = 'Thanks!\n\n— \nMaya'
    const result = mapRange(mapText(codePoints(before), codePoints(after)), block)
    expect(result.intact).toBe(false)
    expect(result.survivors.map((r) => slice(after, r))).toEqual(['Maya'])
  })

  it('absorbs a replacement touching the block and an insertion inside it', () => {
    const replaced = mapRange(
      mapText(codePoints(before), codePoints('Thanks!\n\n— \nMaya, Head of Rooms')),
      block,
    )
    expect(replaced.intact).toBe(false)
    expect(replaced.absorbed.length).toBeGreaterThan(0)

    const inside = mapRange(
      mapText(codePoints(before), codePoints('Thanks!\n\n— \nMaya X, General Manager')),
      block,
    )
    expect(inside.intact).toBe(false)
    expect(inside.absorbed).toEqual([{ start: 16, end: 18 }])
  })

  it('does not absorb text typed at either boundary', () => {
    const after = 'Thanks!\n\n— \nWarmly, Maya, General Manager. Bye'
    const result = mapRange(mapText(codePoints(before), codePoints(after)), block)
    expect(result.intact).toBe(true)
    expect(result.absorbed).toEqual([])
  })

  it('leaves no range when the block is deleted completely', () => {
    const result = mapRange(mapText(codePoints(before), codePoints('Thanks!')), block)
    expect(result).toEqual({ survivors: [], absorbed: [], intact: false })
  })
})

describe('range helpers', () => {
  it('merges overlapping and touching ranges and drops empty ones', () => {
    expect(
      mergeRanges([
        { start: 5, end: 7 },
        { start: 0, end: 2 },
        { start: 2, end: 3 },
        { start: 6, end: 9 },
        { start: 4, end: 4 },
      ]),
    ).toEqual([
      { start: 0, end: 3 },
      { start: 5, end: 9 },
    ])
  })

  it('finds every complete occurrence, including overlapping ones', () => {
    expect(findOccurrences(codePoints('aaa'), codePoints('aa'))).toEqual([
      { start: 0, end: 2 },
      { start: 1, end: 3 },
    ])
    expect(findOccurrences(codePoints('x😀y😀'), codePoints('😀'))).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 4 },
    ])
    expect(findOccurrences(codePoints('abc'), [])).toEqual([])
  })
})

describe('applyTextEdits', () => {
  it('removes ranges once, trims the outer whitespace and maps kept characters', () => {
    const text = codePoints('Hello.\n\nMaya\n')
    const result = applyTextEdits(text, [{ start: 8, end: 12, insert: [] }])
    expect(result.text.join('')).toBe('Hello.')
    expect(result.oldToNew[0]).toBe(0)
    expect(result.oldToNew[8]).toBe(-1)
    expect(result.oldToNew[6]).toBe(-1)
  })

  it('reports the inserted span of a replacement in the result', () => {
    const text = codePoints('Hi\nMaya')
    const result = applyTextEdits(text, [
      { start: 3, end: 7, insert: codePoints('Maya, GM') },
    ])
    expect(result.text.join('')).toBe('Hi\nMaya, GM')
    expect(result.inserted).toEqual([{ start: 3, end: 11 }])
  })

  it('refuses overlapping edits', () => {
    expect(() =>
      applyTextEdits(codePoints('abcdef'), [
        { start: 0, end: 3, insert: [] },
        { start: 2, end: 4, insert: [] },
      ]),
    ).toThrow(RangeError)
  })
})
