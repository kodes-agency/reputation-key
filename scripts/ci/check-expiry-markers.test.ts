import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkExpiryMarkers,
  findBadMarkers,
  runExpiryMarkerGate,
} from './check-expiry-markers'

const ROOT = resolve(import.meta.dirname, '../..')
const NOW = new Date('2026-12-03T10:00:00Z')
const made: string[] = []

function checkout(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'expiry-'))
  made.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

afterEach(() => {
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('expiry markers: one file', () => {
  it('passes a marker dated in the future or today', () => {
    const text = '// remove-by: 2027-03-01 — old links\n// remove-by: 2026-12-03\n'
    expect(findBadMarkers('a.ts', text, NOW)).toEqual([])
  })

  it('fails a marker dated in the past, with its line and reason', () => {
    const text = 'const a = 1\n// remove-by: 2026-12-02 — the redirect for old links\n'
    expect(findBadMarkers('a.ts', text, NOW)).toEqual([
      {
        file: 'a.ts',
        line: 2,
        date: '2026-12-02',
        reason: 'the redirect for old links',
        problem: 'expired',
      },
    ])
  })

  it('reads a marker at the end of a block comment', () => {
    expect(
      findBadMarkers('a.ts', ' * remove-by: 2026-01-01 — gone */', NOW)[0]?.reason,
    ).toBe('gone')
  })

  it.each([
    '// remove-by: soon',
    '// remove-by: 2026-13-01',
    '// remove-by: 2027-02-30',
    '// remove-by 2027-03-01',
    '// remove-by: 27-03-01',
    '// remove-by:',
  ])('fails a malformed date: %s', (line) => {
    expect(findBadMarkers('a.ts', line, NOW).map((m) => m.problem)).toEqual(['malformed'])
  })

  it('ignores text that has no marker', () => {
    expect(findBadMarkers('a.ts', '// removed by 2020-01-01 in review', NOW)).toEqual([])
  })
})

describe('expiry markers: a checkout', () => {
  it('fails on an expired marker in a scanned folder and passes without it', () => {
    const bad = checkout({ 'src/a.ts': '// remove-by: 2026-01-01 — old\n' })
    const good = checkout({ 'src/a.ts': '// remove-by: 2027-01-01 — old\n' })
    expect(checkExpiryMarkers(bad, NOW)).toHaveLength(1)
    expect(checkExpiryMarkers(good, NOW)).toEqual([])
  })

  it('leaves files outside the scanned folders and file types alone', () => {
    const root = checkout({
      'docs/a.md': 'remove-by: 2020-01-01',
      'src/a.md': 'remove-by: 2020-01-01',
      'node_modules/x/a.ts': '// remove-by: 2020-01-01',
    })
    expect(checkExpiryMarkers(root, NOW)).toEqual([])
  })

  it('exits 1 for a bad marker and 0 for none', () => {
    const bad = checkout({ 'src/a.ts': '// remove-by: 2026-01-01\n' })
    expect(runExpiryMarkerGate(bad, NOW)).toBe(1)
    expect(runExpiryMarkerGate(checkout({}), NOW)).toBe(0)
  })
})

describe('expiry markers: this repository', () => {
  it('has no marker past its date', () => {
    expect(checkExpiryMarkers(ROOT, NOW)).toEqual([])
  })
})
