#!/usr/bin/env node
// BQC-7.7 — license policy gate.
//
// Inventories dependency licenses via `pnpm licenses list --json` (prod and
// dev trees separately) and fails on any package whose license is neither in
// the committed allow-list nor covered by a live exception
// (docs/operations/security-ci-policy.md):
//
//   policy file   security/license-policy.json
//   allowed       permissive set (MIT, ISC, BSD-*, Apache-2.0, 0BSD, CC0-1.0,
//                 BlueOak-1.0.0, MIT-0, Python-2.0, Unlicense, WTFPL)
//   expressions   OR permits a choice of complete license terms;
//                 AND requires both branches, respecting SPDX grouping
//   exceptions    { package, license, scope, owner, reason, expiresAt }
//                   package   exact name, or trailing "*" = prefix match
//                             (covers os/cpu-suffixed binary packages)
//                   scope     "prod" | "dev" | "both"
//                   expiresAt ISO date — an EXPIRED exception FAILS the gate;
//                             fewer than NOTICE_DAYS before, it passes with a
//                             workflow warning
//
// Stale exceptions (matching nothing in the scanned trees) are WARNED, not
// failed: os/cpu-restricted optional packages legitimately appear only on the
// platforms they target (e.g. @img/*-linux-x64 exists on CI, not on macOS
// dev machines). Expiry is platform-independent, so it always fails.
// There is no continue-on-error anywhere: a red gate blocks the PR.

import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { isAllowedExpression } from './license-expression.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const POLICY_FILE = join(ROOT, 'security/license-policy.json')
const TODAY = new Date().toISOString().slice(0, 10)
// As in scripts/ci/grype-exception-expiry.ts, which the boundary policy keeps a
// script outside scripts/ci from importing.
const NOTICE_DAYS = 10
const DAY_MS = 24 * 60 * 60 * 1000

function runLicenses(args, allowNoLicenses = false) {
  const res = spawnSync('pnpm', args, {
    cwd: INVENTORY_ROOT,
    encoding: 'utf8',
    shell: false,
  })
  if (res.error) {
    console.error(`[licenses] failed to spawn pnpm: ${res.error.message}`)
    process.exit(2)
  }
  const output = res.stdout.trim()
  if (allowNoLicenses && res.status === 0 && output === 'No licenses in packages found') {
    return null
  }
  try {
    return JSON.parse(output)
  } catch {
    console.error(
      `[licenses] could not parse \`pnpm ${args.join(' ')}\` output ` +
        `(exit ${res.status}) — output shape changed?:\n${res.stderr?.slice(0, 500)}`,
    )
    process.exit(2)
  }
}

function loadPolicy() {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(POLICY_FILE, 'utf8'))
  } catch (err) {
    console.error(`[licenses] cannot read ${POLICY_FILE}: ${err.message}`)
    process.exit(2)
  }
  if (!Array.isArray(parsed?.allowed) || !Array.isArray(parsed?.exceptions)) {
    console.error(
      `[licenses] ${POLICY_FILE} must be { "allowed": [...], "exceptions": [...] }`,
    )
    process.exit(2)
  }
  for (const [i, e] of parsed.exceptions.entries()) {
    const missing = [
      'package',
      'license',
      'scope',
      'owner',
      'reason',
      'expiresAt',
    ].filter((k) => !e[k])
    if (missing.length > 0 || !['prod', 'dev', 'both'].includes(e.scope)) {
      console.error(
        `[licenses] exception #${i} is malformed (need package/license/scope/owner/reason/expiresAt; scope ∈ prod|dev|both): ${JSON.stringify(e)}`,
      )
      process.exit(2)
    }
    if (e.expiresAt < TODAY) {
      console.error(
        `[licenses] FAILED — exception for ${e.package} (${e.license}, owner: ${e.owner}) EXPIRED on ${e.expiresAt}. ` +
          'Renew it with a fresh reason+date or remove the dependency — expired exceptions do not suppress findings.',
      )
      process.exit(1)
    }
  }
  return parsed
}

const packageMatches = (pattern, name) =>
  pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern

const INVENTORY_ROOT = mkdtempSync(join(tmpdir(), 'repkey-license-inventory-'))
const cleanupInventory = () => {
  rmSync(INVENTORY_ROOT, { recursive: true, force: true })
}
process.once('exit', cleanupInventory)
copyFileSync(join(ROOT, 'package.json'), join(INVENTORY_ROOT, 'package.json'))
copyFileSync(join(ROOT, 'pnpm-lock.yaml'), join(INVENTORY_ROOT, 'pnpm-lock.yaml'))
const install = spawnSync('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], {
  cwd: INVENTORY_ROOT,
  encoding: 'utf8',
  shell: false,
})
if (install.error || install.status !== 0) {
  console.error(
    `[licenses] could not materialize the committed dependency graph (exit ${install.status}):\n` +
      `${install.error?.message ?? install.stderr?.slice(-1000) ?? 'unknown install failure'}`,
  )
  process.exit(2)
}

function subtractInventory(allInventory, excludedInventory) {
  const excluded = new Map()
  for (const [license, packages] of Object.entries(excludedInventory)) {
    for (const pkg of packages) {
      const key = `${license}\u0000${pkg.name}\u0000${pkg.version ?? ''}`
      excluded.set(key, (excluded.get(key) ?? 0) + 1)
    }
  }
  const result = {}
  for (const [license, packages] of Object.entries(allInventory)) {
    const devOnly = packages.filter((pkg) => {
      const key = `${license}\u0000${pkg.name}\u0000${pkg.version ?? ''}`
      const remaining = excluded.get(key) ?? 0
      if (remaining === 0) return true
      excluded.set(key, remaining - 1)
      return false
    })
    if (devOnly.length > 0) result[license] = devOnly
  }
  return result
}

const prodInventory = runLicenses(['licenses', 'list', '--json', '--prod'])
const devCommandInventory = runLicenses(['licenses', 'list', '--json', '--dev'], true)
const devInventory =
  devCommandInventory ??
  subtractInventory(runLicenses(['licenses', 'list', '--json']), prodInventory)
const TREES = [
  { scope: 'prod', inventory: prodInventory },
  { scope: 'dev', inventory: devInventory },
]
cleanupInventory()

const policy = loadPolicy()
const allowed = new Set(policy.allowed)
const matchedExceptions = new Set()
const failures = []
const reports = []

for (const tree of TREES) {
  const inventory = tree.inventory
  const summary = []
  for (const [license, packages] of Object.entries(inventory).sort()) {
    summary.push(`${license}×${packages.length}`)
    for (const pkg of packages) {
      if (isAllowedExpression(license, allowed)) continue
      const exception = policy.exceptions.find(
        (e) =>
          packageMatches(e.package, pkg.name) &&
          e.license === license &&
          (e.scope === 'both' || e.scope === tree.scope),
      )
      if (exception) {
        matchedExceptions.add(exception)
        reports.push(
          `  ⊘ excepted (${tree.scope}, expires ${exception.expiresAt}, owner ${exception.owner}): ${pkg.name} ${license} — ${exception.reason}`,
        )
        continue
      }
      failures.push(
        `  ✗ [${tree.scope}] ${pkg.name}@${pkg.version ?? '?'} — license "${license}" is not in the allow-list and has no live exception`,
      )
    }
  }
  reports.unshift(`[licenses] ${tree.scope} tree: ${summary.join(' ') || '(empty)'}`)
}

for (const e of policy.exceptions) {
  if (!matchedExceptions.has(e)) {
    reports.push(
      `  ⚠ stale exception (warning only — os/cpu-conditional packages appear per-platform): ${e.package} ${e.license} matched nothing in the scanned trees`,
    )
  }
}

for (const line of reports) console.log(line)

if (failures.length > 0) {
  console.error(`[licenses] FAILED — ${failures.length} violation(s):`)
  for (const f of failures) console.error(f)
  console.error(
    '[licenses] fix by replacing the dependency, or add a dated, owned exception to ' +
      'security/license-policy.json after review — see docs/operations/security-ci-policy.md',
  )
  process.exit(1)
}

console.log(
  `[licenses] OK — every dependency license is allowed or excepted (${matchedExceptions.size} active exception(s))`,
)
for (const e of policy.exceptions) {
  const daysLeft = (Date.parse(e.expiresAt) - Date.parse(TODAY)) / DAY_MS
  if (daysLeft >= NOTICE_DAYS) continue
  console.log(
    `::warning file=security/license-policy.json,title=License exception expires soon::${e.package} (${e.license}) expires on ${e.expiresAt} (days left: ${daysLeft}). ` +
      'This check fails from the next day: renew it with a fresh reason and date, or remove the dependency.',
  )
}
