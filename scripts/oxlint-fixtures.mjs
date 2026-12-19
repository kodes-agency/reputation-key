// Lints source text under real repository paths with the repository's own
// Oxlint configuration. Oxlint reads files, never standard input, and the
// boundary rules resolve imports against the files on disk, so the fixtures go
// into a copy of the working tree: the real tree is never written to.
//
// A control that expects "no diagnostic" must be able to tell a clean file from
// a file that was never linted. So the helper throws when Oxlint did not lint
// every fixture (an ignored path), when its output is not JSON (a config or
// plugin that failed to load), and on any diagnostic that names no rule (a
// parse error, a rule that crashed). The one codeless diagnostic it returns is
// an unused disable directive, under the rule id `unused-disable-directive`.

import { execFileSync, spawnSync } from 'node:child_process'
import {
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const CLONE_PREFIX = 'oxlint-fixtures-'
const ORPHAN_CANDIDATE = /^oxlint-fixtures-(\d+)-/u
const UNUSED_DIRECTIVE = /^Unused (?:eslint|oxlint)-disable directive/u
const NO_FILES = /No files found to lint/u
const RULE_CODE = /^(.+)\((.+)\)$/u
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024

let sharedClone

/** The tracked and unignored files of the working tree, as paths from the root. */
function treeFiles() {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_OUTPUT_BYTES,
  })
    .split('\0')
    .filter(Boolean)
}

/** Copies the working tree (a copy-on-write clone where the file system has one). */
function copyTree(destination) {
  const made = new Set()
  for (const file of treeFiles()) {
    const folder = join(destination, dirname(file))
    if (!made.has(folder)) {
      mkdirSync(folder, { recursive: true })
      made.add(folder)
    }
    try {
      copyFileSync(join(ROOT, file), join(destination, file), constants.COPYFILE_FICLONE)
    } catch (error) {
      // A tracked file deleted from the working tree is still in the index.
      if (error?.code !== 'ENOENT') throw error
    }
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return error?.code === 'EPERM'
  }
}

/**
 * Removes the copies left by processes that have ended. A test runner can stop
 * a worker without running its exit handler (Vitest's forks pool does), so the
 * next process to make a copy clears them; a copy is named after its process.
 */
function removeOrphanedClones() {
  for (const name of readdirSync(tmpdir())) {
    const owner = ORPHAN_CANDIDATE.exec(name)?.[1]
    if (owner === undefined || isRunning(Number(owner))) continue
    try {
      rmSync(join(tmpdir(), name), { recursive: true, force: true })
    } catch {
      // Best effort: another process may be removing the same copy, or it may
      // belong to another user. This process lints in a copy of its own.
    }
  }
}

/** The copy this process lints in, made on first use and removed when it exits. */
function clone() {
  if (sharedClone !== undefined) return sharedClone
  removeOrphanedClones()
  const directory = mkdtempSync(join(tmpdir(), `${CLONE_PREFIX}${process.pid}-`))
  copyTree(directory)
  symlinkSync(join(ROOT, 'node_modules'), join(directory, 'node_modules'))
  process.once('exit', () => {
    if (directory.startsWith(join(tmpdir(), CLONE_PREFIX))) {
      rmSync(directory, { recursive: true, force: true })
    }
  })
  sharedClone = directory
  return directory
}

/** `local(no-restricted-imports)` becomes `local/no-restricted-imports`, `eslint(no-var)` `no-var`. */
function ruleId(diagnostic) {
  if (diagnostic.code === undefined) {
    if (UNUSED_DIRECTIVE.test(diagnostic.message)) return 'unused-disable-directive'
    throw new Error(
      `Oxlint reported a diagnostic that names no rule in ${diagnostic.filename}: ${diagnostic.message}`,
    )
  }
  const match = RULE_CODE.exec(diagnostic.code)
  if (!match) return diagnostic.code
  return match[1] === 'eslint' ? match[2] : `${match[1]}/${match[2]}`
}

function toResult(diagnostic) {
  const span = diagnostic.labels?.[0]?.span
  return {
    ruleId: ruleId(diagnostic),
    severity: diagnostic.severity,
    message: diagnostic.message,
    line: span?.line ?? 0,
    column: span?.column ?? 0,
  }
}

/** One round: the fixtures are written, linted together and taken out again. */
function lintRound(directory, round, config) {
  const files = round.map(({ file }) => file)
  const saved = new Map(
    files.map((file) => {
      try {
        return [file, readFileSync(join(directory, file))]
      } catch {
        return [file, undefined]
      }
    }),
  )
  try {
    for (const { file, source } of round) {
      mkdirSync(dirname(join(directory, file)), { recursive: true })
      writeFileSync(join(directory, file), source)
    }
    return runOxlint(directory, files, config)
  } finally {
    for (const [file, original] of saved) {
      if (original === undefined) rmSync(join(directory, file), { force: true })
      else writeFileSync(join(directory, file), original)
    }
  }
}

/** Oxlint's JSON report; a run that found no file to lint prints a message instead. */
function readReport(run) {
  if (NO_FILES.test(`${run.stdout}${run.stderr}`)) {
    return { number_of_files: 0, diagnostics: [] }
  }
  try {
    return JSON.parse(run.stdout)
  } catch {
    throw new Error(`Oxlint produced no JSON report (exit ${run.status}): ${run.stderr}`)
  }
}

function runOxlint(directory, files, config) {
  const run = spawnSync(
    join(directory, 'node_modules/.bin/oxlint'),
    [
      '-f',
      'json',
      '--disable-nested-config',
      ...(config ? ['-c', config] : []),
      ...files,
    ],
    { cwd: directory, encoding: 'utf8', maxBuffer: MAX_OUTPUT_BYTES },
  )
  const report = readReport(run)
  if (report.number_of_files !== files.length) {
    throw new Error(
      `Oxlint linted ${report.number_of_files} of ${files.length} fixtures, so ${files.length - report.number_of_files} were ignored (of ${files.slice(0, 5).join(', ')}${files.length > 5 ? ', …' : ''})`,
    )
  }
  return files.map((file) =>
    report.diagnostics.filter(({ filename }) => filename === file).map(toResult),
  )
}

/** Splits fixtures into rounds in which no path occurs twice; each carries its place. */
function inRounds(fixtures) {
  const rounds = []
  const seen = new Map()
  fixtures.forEach((fixture, index) => {
    const turn = seen.get(fixture.file) ?? 0
    seen.set(fixture.file, turn + 1)
    rounds[turn] = [...(rounds[turn] ?? []), { ...fixture, index }]
  })
  return rounds
}

function checkedPath(file) {
  const path = normalize(file)
  if (isAbsolute(path) || path.split(sep).includes('..')) {
    throw new Error(`a fixture path must stay inside the repository: ${file}`)
  }
  return path.split(sep).join('/')
}

/**
 * Lints each `{ file, source }` as the repository file `file`, and returns the
 * diagnostics of each as `{ ruleId, severity, message, line, column }`, in the
 * order the fixtures were given. `config` names a config file to use in place
 * of the repository's, for the helper's own test.
 */
export function lintSources(fixtures, { config } = {}) {
  const directory = clone()
  const results = []
  for (const round of inRounds(
    fixtures.map(({ file, source }) => ({ file: checkedPath(file), source })),
  )) {
    const diagnostics = lintRound(directory, round, config)
    round.forEach(({ index }, place) => {
      results[index] = diagnostics[place]
    })
  }
  return results
}

/** What a test file allows its one Oxlint run: the first run also copies the working tree. */
export const LINT_BATCH_TIMEOUT_MS = 120_000

/** `a/b.test.ts` becomes `a/b-2.test.ts`: the number goes before the first extension. */
function numbered(path, number) {
  const folderEnd = path.lastIndexOf('/') + 1
  const dot = path.indexOf('.', folderEnd + 1)
  return dot === -1
    ? `${path}-${number}`
    : `${path.slice(0, dot)}-${number}${path.slice(dot)}`
}

/**
 * The fixtures of one test file, linted in a single Oxlint run: each run loads
 * the whole configuration and every plugin, so a test file queues its fixtures
 * while it is collected, calls `lint` once in `beforeAll` (with
 * LINT_BATCH_TIMEOUT_MS), and each test reads its own fixture's diagnostics.
 * One run lints each path once, so a second source for a queued path is an error
 * (use `queueFresh`, or another path); the same source twice shares one place.
 */
export function createFixtureBatch() {
  const queued = []
  const byPath = new Map()
  let results

  function queue(file, source) {
    if (results !== undefined)
      throw new Error('a fixture was queued after the batch was linted')
    const path = checkedPath(file)
    const taken = byPath.get(path)
    if (taken === undefined) {
      queued.push({ file: path, source })
      byPath.set(path, { source, place: queued.length - 1 })
      return queued.length - 1
    }
    if (taken.source === source) return taken.place
    throw new Error(
      `${path} is already queued with another source: one run lints a path once, so queue it at another path`,
    )
  }

  return {
    queue,
    /** Like `queue`, at a numbered sibling of `file` when `file` holds another source. */
    queueFresh(file, source) {
      const path = checkedPath(file)
      for (let number = 1; ; number += 1) {
        const candidate = number === 1 ? path : numbered(path, number)
        const taken = byPath.get(candidate)
        if (taken === undefined || taken.source === source)
          return queue(candidate, source)
      }
    },
    lint() {
      results = lintSources(queued)
    },
    /** The diagnostics of a queued fixture; throws before `lint`, so a quiet control was linted. */
    diagnostics(place) {
      const found = results?.[place]
      if (found === undefined)
        throw new Error(`fixture ${place} has no diagnostics: the batch was not linted`)
      return found
    },
  }
}
