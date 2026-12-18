// Lowers the ceilings in file-length.baseline.json to the sizes the files have
// now, counted the way Oxlint's `max-lines` rule counts them (blank and comment
// lines are free). A ceiling never rises; an entry whose file is back under
// the common limit, or gone, is dropped. Run it through
// `pnpm file-length:tighten` after shrinking a file and commit the result.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isEntryPoint } from './entry-point'
import { parseBaseline, serializeBaseline, type RatchetCounts } from './ratchet-baseline'

export const COMMON_LIMIT = 800
const BASELINE_PATH = resolve('scripts/ci/file-length.baseline.json')
const COUNT_PATTERN = /too many lines \((\d+)\)/u

/** Each ceiling lowered to the file's current count; never raised. */
export function tightenCeilings(
  baseline: RatchetCounts,
  current: Readonly<Record<string, number | undefined>>,
  limit: number = COMMON_LIMIT,
): RatchetCounts {
  const next: Record<string, number> = {}
  for (const [file, ceiling] of Object.entries(baseline)) {
    const count = current[file]
    if (count === undefined || count <= limit) continue
    next[file] = Math.min(ceiling, count)
  }
  return next
}

// `max: 0` makes the rule report every file with its count. The config is a
// file of its own, so the repository's overrides (their ceilings) do not apply;
// inline directives are ignored, so a disable comment cannot hide a count.
const COUNT_CONFIG = {
  plugins: [],
  categories: { correctness: 'off' },
  options: { respectEslintDisableDirectives: false },
  rules: { 'max-lines': ['error', { max: 0, skipBlankLines: true, skipComments: true }] },
}

type Diagnostic = { code?: string; message: string; filename: string }

/** Oxlint's JSON report for `files`, counted with `max-lines` at zero. */
function runCount(files: readonly string[]): { diagnostics: Diagnostic[] } {
  const directory = mkdtempSync(join(tmpdir(), 'file-length '))
  try {
    const config = join(directory, 'oxlintrc.json')
    writeFileSync(config, JSON.stringify(COUNT_CONFIG))
    const run = spawnSync(
      resolve('node_modules/.bin/oxlint'),
      ['-c', config, '-f', 'json', '--disable-nested-config', ...files],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    const report = JSON.parse(run.stdout) as {
      diagnostics: Diagnostic[]
      number_of_files: number
    }
    if (report.number_of_files !== files.length) {
      throw new Error(`Oxlint counted ${report.number_of_files} of ${files.length} files`)
    }
    return report
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

// Oxlint always honours its own `oxlint-disable` comments, so a file that holds
// one may be counted as zero. check-lint-suppressions forbids them; this stops
// a ceiling being dropped on a count the comment hid.
const NATIVE_DIRECTIVE = /\boxlint-disable/u

function countLines(files: readonly string[]): Record<string, number> {
  if (files.length === 0) return {}
  for (const file of files) {
    if (NATIVE_DIRECTIVE.test(readFileSync(file, 'utf8'))) {
      throw new Error(
        `cannot count the lines of ${file}: it holds an oxlint-disable directive`,
      )
    }
  }
  const { diagnostics } = runCount(files)
  const counts: Record<string, number> = Object.fromEntries(
    files.map((file) => [file, 0]),
  )
  for (const { code, message, filename } of diagnostics) {
    const count = Number(COUNT_PATTERN.exec(message)?.[1])
    // A file that did not parse, or any other finding, is not a count of zero.
    if (code !== 'eslint(max-lines)' || Number.isNaN(count) || !(filename in counts)) {
      throw new Error(`cannot count the lines of ${filename}: ${message}`)
    }
    counts[filename] = count
  }
  return counts
}

function main() {
  const baseline = parseBaseline(readFileSync(BASELINE_PATH, 'utf8'))
  const files = Object.keys(baseline).filter((file) => existsSync(resolve(file)))
  const next = tightenCeilings(baseline, countLines(files))
  writeFileSync(BASELINE_PATH, serializeBaseline(next), 'utf8')
  process.stdout.write('[file-length] baseline tightened; no ceiling raised\n')
  for (const file of Object.keys(baseline)) {
    const after = next[file]
    if (after !== baseline[file]) {
      process.stdout.write(`  ${file}: ${baseline[file]} → ${after ?? 'removed'}\n`)
    }
  }
}

if (isEntryPoint(import.meta.url)) {
  try {
    main()
  } catch (error: unknown) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
