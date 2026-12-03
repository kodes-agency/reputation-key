// Expiry marker gate (docs/standards.md, section 9, "Expiry markers").
//
// WHAT. Temporary or compatibility code carries a comment
// `remove-by: YYYY-MM-DD`, optionally followed by `— reason`. The gate reads
// every source file under SCANNED_FOLDERS and fails on a marker whose date has
// passed (the date itself is still fine) and on a marker whose date is not a
// real calendar date. It prints the file, line and reason.
//
// WHY. "Until March" in a comment is forgotten in April. A marker the gate
// reads turns the promise into a failing check on the day it falls due, so the
// code is removed or the date is moved on purpose, in review.
//
// This file and its test are skipped: they quote the marker as an example.

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntryPoint } from './entry-point'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SCANNED_FOLDERS = ['src', 'scripts', 'e2e', 'eslint-rules', '.github']
const SCANNED_FILE = /\.(?:[cm]?[jt]sx?|css|sql|sh|ya?ml)$/u
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'coverage', 'storybook-static'])
const SKIPPED_FILES = new Set([
  'scripts/ci/check-expiry-markers.ts',
  'scripts/ci/check-expiry-markers.test.ts',
])
const MARKER = /\bremove-by\b(.*)$/u
const DATED = /^:\s*(\d{4})-(\d{2})-(\d{2})\b\s*(?:[—–-]+\s*(.*?))?\s*(?:\*\/)?\s*$/u

export type Marker = Readonly<{
  file: string
  line: number
  date: string
  reason: string
  problem: 'expired' | 'malformed'
}>

function isCalendarDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/** The markers in one file that fail on `now`: past their date, or without a real one. */
export function findBadMarkers(file: string, text: string, now: Date): Marker[] {
  const today = now.toISOString().slice(0, 10)
  const bad: Marker[] = []
  text.split('\n').forEach((line, index) => {
    const found = MARKER.exec(line)
    if (found === null) return
    const at = { file, line: index + 1 }
    const dated = DATED.exec(found[1] ?? '')
    const [, year = '', month = '', day = '', reason = ''] = dated ?? []
    if (dated === null || !isCalendarDate(Number(year), Number(month), Number(day))) {
      bad.push({ ...at, date: (found[1] ?? '').trim(), reason, problem: 'malformed' })
      return
    }
    const date = `${year}-${month}-${day}`
    if (date < today) bad.push({ ...at, date, reason, problem: 'expired' })
  })
  return bad
}

function listFiles(root: string, directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true })
    .filter((entry) => !SKIPPED_FOLDERS.has(entry.name))
    .flatMap((entry) => {
      const path = `${directory}/${entry.name}`
      return entry.isDirectory() ? listFiles(root, path) : [path]
    })
}

export function checkExpiryMarkers(root: string, now: Date): Marker[] {
  const files = SCANNED_FOLDERS.flatMap((folder) => {
    try {
      return listFiles(root, folder)
    } catch {
      return [] // a checkout without that folder
    }
  })
  return files
    .filter((file) => SCANNED_FILE.test(file) && !SKIPPED_FILES.has(file))
    .flatMap((file) => findBadMarkers(file, readFileSync(join(root, file), 'utf8'), now))
}

export function runExpiryMarkerGate(root: string = ROOT, now: Date = new Date()): number {
  const bad = checkExpiryMarkers(root, now)
  if (bad.length === 0) {
    process.stdout.write('[expiry-markers] ok\n')
    return 0
  }
  const lines = bad.map(
    (m) =>
      `  ${m.file}:${m.line}  ${m.problem === 'expired' ? `expired ${m.date}` : `malformed "${m.date}"`}` +
      (m.reason === '' ? '' : `  — ${m.reason}`),
  )
  process.stderr.write(
    `[expiry-markers] FAILED — ${bad.length} marker(s):\n${lines.join('\n')}\n\n` +
      'Remove the code the marker is on. If it must stay, move the date in this review\n' +
      'and say why. The form is `remove-by: YYYY-MM-DD — reason` (docs/standards.md).\n',
  )
  return 1
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = runExpiryMarkerGate()
}
