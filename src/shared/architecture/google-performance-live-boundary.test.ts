// ADR 0050 §10 — the live Google Performance path must stay free of write
// repositories, queues/jobs, server caches, and Metric dependencies, so a
// Performance value can never become durable.
//
// The validator alone is not a control: asserting it over hand-written
// descriptor arrays only proves the validator works. This suite binds it to
// production code two ways, either of which fails when a forbidden dependency
// is introduced:
//
//   (A) DECLARED INJECTION — `GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS`
//       is exported from the real wiring module, and the call-site parse below
//       requires the properties actually injected into
//       `createGetPropertyGooglePerformance` to equal the descriptors'
//       `injectedAs` names exactly. Adding an injected dependency without a
//       descriptor fails; adding it WITH a descriptor faces the validator.
//
//   (B) TRANSITIVE MODULE GRAPH — the use cases' runtime import closure (V1
//       and V2 share one module, so it includes the V2 report composer and the
//       period and change rules) is walked and every reached module is checked against
//       FORBIDDEN_MODULE_PATHS. This catches a forbidden dependency reached
//       indirectly, with no descriptor to update at all.
//
// Type-only imports are excluded from (B): they are erased, so they cannot make
// a Performance value durable.

import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FORBIDDEN_MODULE_PATHS,
  validateGooglePerformanceLiveDependencies,
} from './google-performance-live-boundary'
import {
  GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS,
  GOOGLE_SEARCH_WORDS_LIVE_DEPENDENCY_DESCRIPTORS,
} from '#/contexts/integration/performance/google-performance-runtime.server'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const BUILD_FILE = join(
  SRC,
  'contexts/integration/performance/google-performance-runtime.server.ts',
)
const USE_CASE_FILE = join(
  SRC,
  'contexts/integration/performance/get-property-google-performance.server.ts',
)
const WIRING_CALLS = ['createGetPropertyGooglePerformance({'] as const
// Search words (release 2): a second use case on the same live path.
const WORDS_USE_CASE_FILE = join(
  SRC,
  'contexts/integration/performance/get-property-google-search-words.server.ts',
)
const WORDS_ADAPTER_FILE = join(
  SRC,
  'contexts/integration/performance/google-search-words.adapter.server.ts',
)
const WORDS_WIRING_CALL = 'createGetPropertyGoogleSearchWords({'

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

/**
 * Top-level property names of the object literal passed to the wiring call.
 * Brace/paren/bracket depth is tracked, so only depth-0 text contributes: the
 * commas and keys of nested literals (the `fetchReport` / `issueLease` argument
 * objects and arrow parameter lists) are skipped. Each depth-0 comma-separated
 * segment yields its key — the identifier before `:`, or the whole identifier
 * for a shorthand property.
 */
function injectedPropertyNames(source: string, wiringCall: string): string[] {
  const start = source.indexOf(wiringCall)
  if (start === -1)
    throw new Error(`wiring call '${wiringCall}' not found in the Performance runtime`)
  let depth = 0
  const segments: string[] = []
  let segment = ''
  for (let index = start + wiringCall.length; index < source.length; index++) {
    const char = source[index]!
    if (char === '{' || char === '(' || char === '[') {
      depth++
      continue
    }
    if (char === '}' || char === ')' || char === ']') {
      if (depth === 0) break // closes the wiring argument object
      depth--
      continue
    }
    if (depth > 0) continue
    if (char === ',') {
      segments.push(segment)
      segment = ''
      continue
    }
    segment += char
  }
  segments.push(segment)
  return segments
    .map((entry) => /^[\s]*([A-Za-z0-9_$]+)/.exec(entry.split(':')[0]!)?.[1] ?? '')
    .filter(Boolean)
}

const FROM_RE =
  /\b(?:import|export)\s+(type\s+)?((?:(?!\b(?:import|export)\b)[^;'"])*)\s*from\s*['"]([^'"]+)['"]/g
const SIDE_EFFECT_RE = /\bimport\s+['"]([^'"]+)['"]/g
const DYNAMIC_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g

function isTypeOnlyClause(clause: string): boolean {
  const brace = /\{([^}]*)\}/.exec(clause)
  if (!brace) return false
  const specifiers = brace[1]!
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  return specifiers.length > 0 && specifiers.every((part) => /^type\b/.test(part))
}

/** Non-erased import specifiers of a module. */
function runtimeSpecifiers(code: string): string[] {
  const out: string[] = []
  let match: RegExpExecArray | null
  FROM_RE.lastIndex = 0
  while ((match = FROM_RE.exec(code)) !== null) {
    if (match[1]) continue // `import type` / `export type`
    if (isTypeOnlyClause(match[2]!)) continue // every specifier inline-`type`
    out.push(match[3]!)
  }
  SIDE_EFFECT_RE.lastIndex = 0
  while ((match = SIDE_EFFECT_RE.exec(code)) !== null) out.push(match[1]!)
  DYNAMIC_RE.lastIndex = 0
  while ((match = DYNAMIC_RE.exec(code)) !== null) out.push(match[1]!)
  return out
}

/** Absolute path for a repo-local specifier, or null for bare packages. */
function resolveSpecifier(specifier: string, fromFile: string): string | null {
  const clean = specifier.replace(/\?.*$/, '')
  let base: string
  if (clean.startsWith('#/')) base = join(SRC, clean.slice(2))
  else if (clean.startsWith('.')) base = resolve(dirname(fromFile), clean)
  else return null
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ]) {
    if (
      /\.tsx?$/.test(candidate) &&
      existsSync(candidate) &&
      statSync(candidate).isFile()
    ) {
      return candidate
    }
  }
  throw new Error(
    `cannot resolve '${specifier}' imported from ${relative(ROOT, fromFile)}`,
  )
}

/** Repo-relative paths in the runtime import closure of `entry`, excluding it. */
function runtimeModuleClosure(entry: string): string[] {
  const seen = new Set<string>([entry])
  const queue = [entry]
  const reached: string[] = []
  while (queue.length > 0) {
    const file = queue.pop()!
    for (const specifier of runtimeSpecifiers(
      stripComments(readFileSync(file, 'utf8')),
    )) {
      const resolved = resolveSpecifier(specifier, file)
      if (!resolved || seen.has(resolved)) continue
      seen.add(resolved)
      reached.push(relative(ROOT, resolved).split('\\').join('/'))
      queue.push(resolved)
    }
  }
  return reached
}

describe('architecture: live Google Performance has no persistence dependency', () => {
  it('accepts the real wiring descriptors exported from the Performance runtime', () => {
    expect(GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS.length).toBeGreaterThan(0)
    expect(
      validateGooglePerformanceLiveDependencies(
        GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS,
      ),
    ).toEqual({ ok: true })
  })

  it.each(WIRING_CALLS)(
    'declares exactly the dependencies the real call site %s injects',
    (wiringCall) => {
      // Binds the descriptor array to production wiring: an injected dependency
      // with no descriptor (or a stale descriptor) fails here, so the validator
      // can no longer be bypassed by simply not declaring the new dependency.
      const injected = injectedPropertyNames(
        stripComments(readFileSync(BUILD_FILE, 'utf8')),
        wiringCall,
      )
      expect(injected.length).toBeGreaterThan(0)
      expect([...injected].sort()).toEqual(
        GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS.map(
          (descriptor) => descriptor.injectedAs,
        ).sort(),
      )
    },
  )

  it('accepts and binds the search words wiring the same way', () => {
    expect(
      validateGooglePerformanceLiveDependencies(
        GOOGLE_SEARCH_WORDS_LIVE_DEPENDENCY_DESCRIPTORS,
      ),
    ).toEqual({ ok: true })
    const injected = injectedPropertyNames(
      stripComments(readFileSync(BUILD_FILE, 'utf8')),
      WORDS_WIRING_CALL,
    )
    expect([...injected].sort()).toEqual(
      GOOGLE_SEARCH_WORDS_LIVE_DEPENDENCY_DESCRIPTORS.map(
        (descriptor) => descriptor.injectedAs,
      ).sort(),
    )
    for (const descriptor of GOOGLE_SEARCH_WORDS_LIVE_DEPENDENCY_DESCRIPTORS) {
      expect(resolveSpecifier(descriptor.modulePath, BUILD_FILE)).not.toBeNull()
    }
  })

  it('names a module specifier that resolves for every declared dependency', () => {
    for (const descriptor of GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS) {
      expect(
        resolveSpecifier(descriptor.modulePath, BUILD_FILE),
        `${descriptor.injectedAs} names an unresolvable module`,
      ).not.toBeNull()
    }
  })

  it.each([USE_CASE_FILE, WORDS_USE_CASE_FILE, WORDS_ADAPTER_FILE])(
    'reaches no forbidden module in the transitive runtime graph of %s',
    (entry) => {
      const reached = runtimeModuleClosure(entry)
      expect(reached.length).toBeGreaterThan(0)
      const violations = reached.filter((modulePath) =>
        FORBIDDEN_MODULE_PATHS.some((pattern) => pattern.test(`/${modulePath}`)),
      )
      expect(
        violations,
        'ADR 0050 §10: the live Performance path reached a write repository, queue/job, cache, or Metric module',
      ).toEqual([])
    },
  )

  it('reaches the comparison composer and the domain modules from the use case', () => {
    expect(runtimeModuleClosure(USE_CASE_FILE)).toEqual(
      expect.arrayContaining([
        'src/contexts/integration/performance/google-performance-comparison.server.ts',
        'src/contexts/integration/domain/google-performance-period.ts',
        'src/contexts/integration/domain/google-performance-change.ts',
      ]),
    )
  })

  it.each(['write_repository', 'queue', 'server_cache', 'metric_key'] as const)(
    'rejects an injected %s dependency',
    (kind) => {
      // Mirrors what a real regression looks like once its descriptor is added.
      expect(
        validateGooglePerformanceLiveDependencies([
          ...GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS,
          { kind, modulePath: `#/injected/${kind}` },
        ]),
      ).toEqual({ ok: false, violations: [`${kind}:#/injected/${kind}`] })
    },
  )

  it.each([
    '#/contexts/integration/connections/google-connection-repository.server',
    '#/contexts/integration/imports/import-gbp-property-item-job.server',
    '#/shared/cache/google-performance-cache',
  ] as const)(
    'rejects an allowed-kind dependency from forbidden module %s',
    (modulePath) => {
      // Kind alone is not enough: a write repository injected under an allowed
      // kind must still fail on its module path.
      expect(
        validateGooglePerformanceLiveDependencies([
          { kind: 'google_performance_source', modulePath },
        ]),
      ).toEqual({ ok: false, violations: [`google_performance_source:${modulePath}`] })
    },
  )

  it('rejects unknown dependency categories fail-closed', () => {
    expect(
      validateGooglePerformanceLiveDependencies([
        { kind: 'future_dependency', modulePath: '#/future/module' },
      ]),
    ).toEqual({ ok: false, violations: ['future_dependency:#/future/module'] })
  })
})
