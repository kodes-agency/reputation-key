// The probe corpus behind oxlint-rule-coverage.test.ts: for each rule the
// repository turns on in oxlint.config.ts, source text that rule must report,
// at a path its `files` globs cover. A rule that stops firing (a renamed id, a
// dropped override, an Oxlint default that changed) fails the test that runs
// these through the real config.
//
// A forbidden Tailwind class is written as parts and joined, so a planted
// violation never becomes a candidate class in the generated stylesheet (the
// stylesheet scan reads every source file it is not told to skip).

import { readFileSync } from 'node:fs'

/** Source `source` must make `rule` report when linted as the repository file `file`. */
export interface Probe {
  rule: string
  file: string
  source: string
}

/** A rule configured in oxlint.config.ts that no source can make report here: why, and the nearest source. */
export interface DormantRule {
  reason: string
  file: string
  source: string
}

export const DORMANT_RULES: Readonly<Record<string, DormantRule>> = {
  '@tanstack/query/no-void-query-fn': {
    reason:
      "needs the TypeScript program's type checker (parserServices.program), which an Oxlint JS plugin, like the ESLint run before it, does not have",
    file: 'src/components/oxlint-probes/dormant-no-void-query-fn.tsx',
    source:
      "import { useQuery } from '@tanstack/react-query'\nexport const q = () => useQuery({ queryKey: ['a'], queryFn: async () => { await fetch('x') } })",
  },
  'react-hooks-js/config': {
    reason:
      'reports an invalid React Compiler option; the plugin takes its options from the rule options, which oxlint.config.ts does not set, and reads no pragma comments',
    file: 'src/components/oxlint-probes/dormant-config.tsx',
    source: '// @compilationMode:"bogus"\nexport function C() { return <div /> }',
  },
  'react-hooks-js/gating': {
    reason:
      'reports a bad dynamic gating directive; the plugin only reads one when the dynamicGating compiler option is set, and oxlint.config.ts sets no options',
    file: 'src/components/oxlint-probes/dormant-gating.tsx',
    source: "export function C() { 'use memo if(not valid)'; return <div /> }",
  },
  'react-hooks-js/preserve-manual-memoization': {
    reason:
      'no source reports it with this plugin version and its lint-mode compiler options (about twenty candidates tried: a dependency list that is narrower, wider, mutated later or reassigned); the plugin reports the same cases as exhaustive-deps and immutability',
    file: 'src/components/oxlint-probes/dormant-preserve-manual-memoization.tsx',
    source:
      "import { useMemo } from 'react'\nexport function C({ data }: { data: number[] }) { const p = useMemo(() => data.map((i) => i * 2), [data.length]); return <div>{p.length}</div> }",
  },
}

const dash = (...parts: string[]) => parts.join('-')
const slug = (rule: string) => rule.replace(/[@/]/gu, '_')

const NBSP = ' '

// ─── Native rules ───────────────────────────────────────────────────────────

/** Valid TypeScript and JavaScript both, so each is linted as .ts, .tsx and .mjs. */
const SHARED_SOURCES: Record<string, string> = {
  'for-direction': 'for (let i = 0; i < 10; i--) {}',
  'no-async-promise-executor': 'export const p = new Promise(async (r) => r(1))',
  'no-case-declarations':
    'export function f(x) { switch (x) { case 1: let y = 1; return y } return 0 }',
  'no-compare-neg-zero': 'export const b = (x) => x === -0',
  'no-cond-assign': 'export function f(a) { let b = 0; if (b = a) return b; return 0 }',
  'no-constant-binary-expression': 'export const c = (a) => a + 1 ?? 2',
  'no-constant-condition': 'export function f() { if (true) return 1; return 2 }',
  'no-control-regex': 'export const r = /\\x1f/',
  'no-debugger': 'export function f() { debugger }',
  'no-dupe-else-if':
    'export function f(a) { if (a) return 1; else if (a) return 2; return 3 }',
  'no-duplicate-case':
    'export function f(a) { switch (a) { case 1: return 1; case 1: return 2 } return 0 }',
  'no-empty': 'export function f() { try { f() } catch {} }',
  'no-empty-character-class': 'export const r = /^abc[]/',
  'no-empty-pattern': 'export function f({}) { return 1 }',
  'no-empty-static-block': 'export class A { static {} }',
  'no-ex-assign': 'export function f() { try { f() } catch (e) { e = 1; return e } }',
  'no-extra-boolean-cast': 'export const b = (a) => !!!a',
  'no-fallthrough':
    'export function f(a) { let x = 0; switch (a) { case 1: x = 1\n case 2: x = 2; break } return x }',
  'no-global-assign': 'Object = null',
  'no-invalid-regexp': "export const r = new RegExp('[')",
  'no-irregular-whitespace': `export const a${NBSP}= 1`,
  'no-loss-of-precision': 'export const n = 9007199254740993',
  'no-misleading-character-class': 'export const r = /^[A\u0301]$/u',
  'no-prototype-builtins': 'export const h = (o) => o.hasOwnProperty("x")',
  'no-regex-spaces': 'export const r = /a   b/',
  'no-self-assign': 'export function f(a) { a = a; return a }',
  'no-shadow-restricted-names': 'export function f(undefined) { return undefined }',
  'no-sparse-arrays': 'export const a = [1, , 2]',
  'no-unassigned-vars': 'export function f() { let x; return x }',
  'no-unsafe-finally': 'export function f() { try { return 1 } finally { return 2 } }',
  'no-unsafe-optional-chaining': 'export const f = (o) => (o?.a)()',
  'no-unused-expressions': 'export function f(a) { a; return 1 }',
  'no-unused-labels': 'export function f() { A: for (;;) { break } }',
  'no-unused-private-class-members': 'export class A { #x = 1 }',
  'no-unused-vars': 'function unused() {}\nexport {}',
  'no-useless-assignment': 'export function f() { let v = 1; v = 2; v = 3; return v }',
  'no-useless-backreference': 'export const r = /(a)|\\1b/',
  'no-useless-catch': 'export function f() { try { f() } catch (e) { throw e } }',
  'no-useless-escape': "export const s = '\\a'",
  'no-array-constructor': 'export const a = new Array(1, 2)',
  'preserve-caught-error':
    "export function f() { try { f() } catch (e) { throw new Error('x') } }",
  'require-yield': 'export function* g() { return 1 }',
  'use-isnan': 'export const b = (a) => a === NaN',
  'valid-typeof': "export const b = (a) => typeof a === 'strng'",
}

/** TypeScript only: typescript-eslint's eslint-recommended turns these on for TypeScript alone. */
const TS_ONLY_NATIVE: Record<string, string> = {
  'no-var': 'export var v = 1',
  'prefer-const': 'export function f() { let a = 1; return a }',
  'prefer-rest-params': 'export function f() { return arguments }',
  'prefer-spread': 'export const r = (f, a) => f.apply(null, a)',
}

/** JavaScript only: the compiler checks these in TypeScript, so they are off there. */
const JS_ONLY_NATIVE: Record<string, string> = {
  'constructor-super': 'export class A extends B { constructor() {} }\nclass B {}',
  'getter-return': 'export const o = { get a() {} }',
  'no-class-assign': 'class A {}\nA = 1\nexport { A }',
  'no-const-assign': 'const a = 1\na = 2\nexport { a }',
  'no-dupe-class-members': 'export class A { m() {} m() {} }',
  'no-dupe-keys': 'export const o = { a: 1, a: 2 }',
  'no-func-assign': 'function f() {}\nf = 1\nexport { f }',
  'no-import-assign': "import fs from 'node:fs'\nfs = 1\nexport { fs }",
  'no-new-native-nonconstructor': 'export const s = new Symbol("x")',
  'no-obj-calls': 'export const m = Math()',
  'no-redeclare': 'var a = 1\nvar a = 2\nexport { a }',
  'no-setter-return': 'export const o = { set a(v) { return v } }',
  'no-this-before-super':
    'class B {}\nexport class A extends B { constructor() { this.a = 1; super() } }',
  'no-undef': 'export const a = undefinedThing',
  'no-unreachable': 'export function f() { return 1; f() }',
  'no-unsafe-negation': 'export const b = (k, o) => !k in o',
}

/** Sloppy-mode only syntax: a script (.cjs), not a module. */
const SLOPPY_SOURCES: Record<string, string> = {
  'no-delete-var': 'var x = 1\ndelete x',
  'no-with': 'with (Math) { PI }',
  'local/no-dupe-args': 'function f(a, a) { return a }',
  'local/no-octal': 'var n = 010',
  'no-nonoctal-decimal-escape': "var s = '\\8'",
}

/** Only in TypeScript: types or syntax JavaScript has not got. */
const TS_SOURCES: Record<string, string> = {
  'local/ban-ts-comment':
    '// @ts-ignore\nexport const a: number = 1\n// @ts-expect-error\nexport const b: string = 2',
  'typescript/no-duplicate-enum-values': 'export enum E { A = 1, B = 1 }',
  'typescript/no-empty-object-type': 'export interface I {}',
  'typescript/no-explicit-any': 'export const a = (x: any) => x',
  'typescript/no-extra-non-null-assertion':
    'export const f = (a?: { b: number }) => a!!.b',
  'typescript/no-misused-new': 'export interface I { new (): I }',
  'typescript/no-namespace': 'export namespace N { export const a = 1 }',
  'typescript/no-non-null-asserted-optional-chain':
    'export const f = (a?: { b: number }) => a?.b!',
  'typescript/no-require-imports': "export const m = require('node:fs')",
  'typescript/no-this-alias': 'export class A { m() { const self = this; return self } }',
  'typescript/no-unnecessary-type-constraint':
    'export function f<T extends unknown>(a: T) { return a }',
  'typescript/no-unsafe-declaration-merging':
    'export interface Foo { a: number }\nexport class Foo { a = 1 }',
  'typescript/no-unsafe-function-type': 'export type F = Function',
  'typescript/no-wrapper-object-types': 'export type S = String',
  'typescript/prefer-as-const': "export const a = 'x' as 'x'",
  'typescript/prefer-namespace-keyword': 'declare module Foo { const a: number }',
  'typescript/triple-slash-reference': '/// <reference path="./a.d.ts" />\nexport {}',
}

/** The rules whose only fixtures are sloppy-mode scripts, which a module cannot hold. */
export const SLOPPY_ONLY_RULES: readonly string[] = Object.keys(SLOPPY_SOURCES)

/** Declaration files, where the rules that make sense for them are all that is asked. */
const DECLARATION_SOURCES: Record<string, string> = {
  'typescript/no-explicit-any': 'export declare const a: any',
  'typescript/no-empty-object-type': 'export interface I {}',
  'typescript/no-unsafe-function-type': 'export type F = Function',
  'typescript/no-wrapper-object-types': 'export type S = String',
  'typescript/prefer-namespace-keyword': 'declare module Foo { const a: number }',
  'typescript/triple-slash-reference': '/// <reference path="./a.d.ts" />\nexport {}',
}

/** What typescript-eslint ran on JavaScript too, as ports (eslint-rules/js-only.mjs). */
const JS_PORT_SOURCES: Record<string, string> = {
  'local/ban-ts-comment': '// @ts-ignore\nvar a = 1',
  'local/no-this-alias': 'class A { m() { const self = this; return self } }',
  'local/triple-slash-reference': '/// <reference path="./a.d.ts" />\nvar a = 1',
}

/** The JavaScript-only rules whose fixtures the TypeScript parser accepts, to show them off. */
const QUIET_IN_TYPESCRIPT = [
  'constructor-super',
  'getter-return',
  'no-dupe-keys',
  'no-new-native-nonconstructor',
  'no-obj-calls',
  'no-setter-return',
  'no-this-before-super',
  'no-undef',
  'no-unreachable',
  'no-unsafe-negation',
]
const pick = (sources: Record<string, string>, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, sources[name] ?? '']))

const TS_DIR = 'src/shared/oxlint-probes'
const JS_DIR = 'scripts/oxlint-probes'
const JS_EXTENSIONS = ['mjs', 'js', 'cjs', 'jsx']

const forEach = (
  sources: Record<string, string>,
  file: (name: string, rule: string) => string[],
): Probe[] =>
  Object.entries(sources).flatMap(([rule, source]) =>
    file(slug(rule), rule).map((path) => ({ rule, file: path, source })),
  )

const nativeProbes = (): Probe[] => [
  ...forEach(SHARED_SOURCES, (name) => [
    `${TS_DIR}/${name}.ts`,
    `${TS_DIR}/${name}.tsx`,
    `${JS_DIR}/${name}.mjs`,
  ]),
  ...forEach(TS_ONLY_NATIVE, (name) => [`${TS_DIR}/${name}.ts`, `${TS_DIR}/${name}.tsx`]),
  ...forEach(JS_ONLY_NATIVE, (name) => [`${JS_DIR}/${name}.mjs`]),
  ...forEach(SLOPPY_SOURCES, (name) => [`${JS_DIR}/${name}.cjs`]),
  ...forEach(TS_SOURCES, (name) => [`${TS_DIR}/${name}.ts`, `${TS_DIR}/${name}.tsx`]),
  ...forEach(DECLARATION_SOURCES, (name) => [`${TS_DIR}/${name}.d.ts`]),
  ...forEach(JS_PORT_SOURCES, (name) =>
    JS_EXTENSIONS.map((extension) => `${JS_DIR}/${name}.${extension}`),
  ),
  // A description of two characters, counted as graphemes as typescript-eslint
  // did; Oxlint's native rule counted UTF-8 bytes and let both pass.
  ...['\u00e9\u00e9', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'].map(
    (description, index) => ({
      rule: 'local/ban-ts-comment',
      file: `${TS_DIR}/ban-ts-comment-unicode-${index}.ts`,
      source: `// @ts-expect-error ${description}\nexport const a = 1`,
    }),
  ),
  // typescript-eslint's no-require-imports ran on JavaScript as well.
  ...['mjs', 'cjs'].map((extension) => ({
    rule: 'typescript/no-require-imports',
    file: `${JS_DIR}/no-require-imports.${extension}`,
    source: "const fs = require('node:fs')\nfs.readFile()",
  })),
]

/** Quiet controls: `rule` must not report `source` at `file`, a path that is linted all the same. */
export const QUIET_PROBES: readonly Probe[] = [
  // typescript-eslint's eslint-recommended: the compiler's checks are off for TypeScript.
  ...forEach(pick(JS_ONLY_NATIVE, QUIET_IN_TYPESCRIPT), (name) => [
    `${TS_DIR}/quiet-${name}.ts`,
  ]),
  // A described @ts-expect-error, and a @ts-nocheck below the first statement,
  // which does nothing: typescript-eslint reported neither.
  {
    rule: 'local/ban-ts-comment',
    file: `${TS_DIR}/quiet-ban-ts-comment.ts`,
    source:
      '// @ts-expect-error a reason\nexport const a: number = 1\n// @ts-nocheck\nexport const b = 2',
  },
  // ...and its TypeScript-only rules do not run on JavaScript.
  ...forEach(TS_ONLY_NATIVE, (name) => [`${JS_DIR}/quiet-${name}.mjs`]),
  // Where an area owns the dependency, its import ban is lifted.
  {
    rule: 'local/no-restricted-imports',
    file: 'src/shared/db/oxlint-probe-quiet-imports.ts',
    source: "import React from 'react'\nexport const keep = React\n",
  },
  {
    rule: 'local/no-restricted-imports',
    file: 'src/contexts/identity/infrastructure/oxlint-probe-quiet-imports.ts',
    source: "import { sql } from 'drizzle-orm'\nexport const keep = sql\n",
  },
  // Security rules cover src, not scripts.
  {
    rule: 'security/detect-eval-with-expression',
    file: 'scripts/oxlint-probe-quiet-security.mjs',
    source: 'export const f = (x) => eval(x)\n',
  },
  {
    rule: 'security/detect-object-injection',
    file: 'src/shared/oxlint-probes/quiet-object-injection.ts',
    source: 'export const f = (o: Record<string, number>, k: string) => o[k]\n',
  },
]

// ─── The repository's own rules ─────────────────────────────────────────────

const COMPONENT = 'src/components/layout/oxlint-probe.tsx'
const FEATURE_UI = 'src/contexts/identity/staff/ui/oxlint-probe.tsx'
const ROUTE = 'src/routes/_authenticated/oxlint-probe.tsx'
const UI_SCOPES = [COMPONENT, FEATURE_UI, ROUTE]

const tone = (...parts: string[]) => `"${dash(...parts)}"`

const UI_SOURCES: Record<string, { files: string[]; source: string }> = {
  'ui-pattern/important-ink': {
    files: UI_SCOPES,
    source: `export const A = () => <a className=${tone('!text', 'negative')}>Open</a>`,
  },
  'ui-pattern/palette-colour': {
    files: UI_SCOPES,
    source: `export const tone = ${tone('text', 'red', '500')}`,
  },
  'ui-pattern/fill-grade-red-text': {
    files: UI_SCOPES,
    source: `export const ink = ${tone('text', 'destructive')}`,
  },
  'ui-pattern/destructive-class': {
    files: UI_SCOPES,
    source: `export const B = () => <Button className=${tone('bg', 'destructive')}>Delete</Button>`,
  },
  'ui-pattern/control-size': {
    files: UI_SCOPES,
    source: `export const B = () => <Button className=${tone('h', '6')}>Save</Button>`,
  },
  'ui-pattern/raw-button': {
    files: UI_SCOPES,
    source: 'export const B = () => <button type="button">Save</button>',
  },
  'ui-pattern/load-more-label': {
    files: UI_SCOPES,
    source: 'export const B = () => <Button>Load more</Button>',
  },
  'ui-pattern/gutter-bleed': {
    files: UI_SCOPES,
    source: `export const gutter = ${tone('-mx', '4')}`,
  },
  'ui-pattern/case-folded-search': {
    files: UI_SCOPES,
    source:
      'export const hit = (items: string[], q: string) => items.filter((i) => i.toLowerCase().includes(q))',
  },
  'ui-pattern/alert-glyph-aliases': {
    files: UI_SCOPES,
    source:
      "import { AlertCircle } from 'lucide-react'\nexport const Glyph = AlertCircle",
  },
  'ui-pattern/strip-scroll-imports': {
    files: UI_SCOPES,
    source: "import { strip } from '../ui/strip-scroll'\nexport const keep = strip",
  },
  'ui-pattern/route-page-state': {
    files: [ROUTE],
    source: 'export const Page = () => <Skeleton />',
  },
  'ui-pattern/unavailable-redirect': {
    files: [ROUTE],
    source: "export const gate = () => { throw redirect({ to: '/unavailable' }) }",
  },
  'ui-pattern/role-denial-redirect': {
    files: [ROUTE],
    source:
      "export const gate = (role: string) => { if (!can(role, 'goal.read')) throw redirect({ to: '/properties' }) }",
  },
}

const uiProbes = (): Probe[] =>
  Object.entries(UI_SOURCES).flatMap(([rule, { files, source }]) =>
    files.map((file) => ({
      rule,
      file: file.replace('oxlint-probe', slug(rule)),
      source,
    })),
  )

const DOUBLE_CAST = 'export const a = (x: number) => x as unknown as string'
const RESTRICTED_IMPORT_LIBRARY: [string, string, string][] = [
  [
    'src/shared/oxlint-probes/imports-drizzle.ts',
    "import { sql } from 'drizzle-orm'",
    'sql',
  ],
  [
    'src/contexts/identity/domain/oxlint-probe-imports.ts',
    "import { useState } from 'react'",
    'useState',
  ],
  [
    'src/contexts/identity/application/oxlint-probe-imports.ts',
    "import { sql } from 'drizzle-orm'",
    'sql',
  ],
  [
    'src/contexts/identity/staff/ui/oxlint-probe-imports.tsx',
    "import { thing } from './get-thing.server'",
    'thing',
  ],
  [
    'src/shared/events/oxlint-probe-imports.ts',
    "import { sql } from 'drizzle-orm'",
    'sql',
  ],
  ['src/routes/oxlint-probe-imports.tsx', "import { sql } from 'drizzle-orm'", 'sql'],
]

const restrictedImportProbes = (): Probe[] =>
  RESTRICTED_IMPORT_LIBRARY.map(([file, importLine, name]) => ({
    rule: 'local/no-restricted-imports',
    file,
    source: `${importLine}\nexport const keep = ${name}\n`,
  }))

const zodProbes = (): Probe[] =>
  [
    '.storybook/oxlint-probe-zod.ts',
    'e2e/oxlint-probe-zod.ts',
    'scripts/oxlint-probe-zod.ts',
    'scripts/oxlint-probe-zod.mjs',
    'server/oxlint-probe-zod.ts',
    'src/shared/oxlint-probe-zod.ts',
  ].map((file) => ({
    rule: 'local/zod-v4',
    file,
    source: "import { z } from 'zod'\nexport const s = z.string()\n",
  }))

const REACT_HOOKS_SOURCES: Record<string, string> = {
  'error-boundaries':
    'function Child() { return <div /> }\nexport function C() { try { return <Child /> } catch { return null } }',
  'exhaustive-deps':
    "import { useEffect } from 'react'\nexport function C({ a }: { a: number }) { useEffect(() => { console.log(a) }, []); return <div /> }",
  globals: 'let count = 0\nexport function C() { count = 1; return <div>{count}</div> }',
  immutability: 'export function C(props: { x: number }) { props.x = 1; return <div /> }',
  'incompatible-library':
    "import { useForm } from 'react-hook-form'\nexport function C() { const { watch } = useForm(); const v = watch('x'); return <div>{String(v)}</div> }",
  purity: 'export function C() { const n = Math.random(); return <div>{n}</div> }',
  refs: "import { useRef } from 'react'\nexport function C() { const r = useRef(0); return <div>{r.current}</div> }",
  'rules-of-hooks':
    "import { useState } from 'react'\nexport function C({ x }: { x: boolean }) { if (x) { useState(0) } return <div /> }",
  'set-state-in-effect':
    "import { useEffect, useState } from 'react'\nexport function C() { const [x, setX] = useState(0); useEffect(() => { setX(1) }, []); return <div>{x}</div> }",
  'set-state-in-render':
    "import { useState } from 'react'\nexport function C() { const [x, setX] = useState(0); setX(1); return <div>{x}</div> }",
  'static-components':
    'export function C() { const Inner = () => <div />; return <Inner /> }',
  'unsupported-syntax':
    "export function C() { const v = eval('1'); return <div>{v}</div> }",
  'use-memo':
    "import { useMemo } from 'react'\nexport function C({ a }: { a: number }) { const v = useMemo(async () => a, [a]); return <div>{String(v)}</div> }",
}

const reactHooksProbes = (): Probe[] =>
  Object.entries(REACT_HOOKS_SOURCES).flatMap(([name, source]) => [
    {
      rule: `react-hooks-js/${name}`,
      file: `src/components/oxlint-probes/${name}.tsx`,
      source,
    },
    {
      rule: `react-hooks-js/${name}`,
      file: `src/contexts/identity/staff/ui/oxlint-${name}.tsx`,
      source,
    },
  ])

const TANSTACK_SOURCES: Record<string, string> = {
  'exhaustive-deps':
    "import { useQuery } from '@tanstack/react-query'\nexport const q = (id: number) => useQuery({ queryKey: ['a'], queryFn: () => fetch(String(id)) })",
  'infinite-query-property-order':
    "import { useInfiniteQuery } from '@tanstack/react-query'\nexport const q = () => useInfiniteQuery({ queryKey: ['a'], getNextPageParam: () => 1, queryFn: () => 1, initialPageParam: 0 })",
  'mutation-property-order':
    "import { useMutation } from '@tanstack/react-query'\nexport function C() { return useMutation({ mutationFn: () => Promise.resolve(1), onError: () => 1, onMutate: () => 1 }) }",
  'no-rest-destructuring':
    "import { useQuery } from '@tanstack/react-query'\nexport const q = () => { const { data, ...rest } = useQuery({ queryKey: ['a'], queryFn: () => 1 }); return [data, rest] }",
  'no-unstable-deps':
    "import { useMutation } from '@tanstack/react-query'\nimport { useCallback } from 'react'\nexport function C() { const mutation = useMutation({ mutationFn: () => Promise.resolve(1) }); return useCallback(() => mutation.mutate(), [mutation]) }",
  'stable-query-client':
    "import { QueryClient } from '@tanstack/react-query'\nexport function C() { const client = new QueryClient(); return client }",
}

const tanstackProbes = (): Probe[] =>
  Object.entries(TANSTACK_SOURCES).flatMap(([name, source]) => [
    {
      rule: `@tanstack/query/${name}`,
      file: `src/components/oxlint-probes/query-${name}.tsx`,
      source,
    },
    {
      rule: `@tanstack/query/${name}`,
      file: `src/contexts/identity/staff/ui/oxlint-query-${name}.tsx`,
      source,
    },
  ])

const SECURITY_SOURCES: Record<string, string> = {
  'detect-bidi-characters': `export const a = 1 // ‮ hidden`,
  'detect-buffer-noassert': 'export const f = (b: Buffer) => b.readUInt8(0, true)',
  'detect-child-process':
    "import cp from 'node:child_process'\nexport const f = (c: string) => cp.exec(c)",
  'detect-disable-mustache-escape':
    'export const f = (m: { escapeMarkup: boolean }) => { m.escapeMarkup = false }',
  'detect-eval-with-expression': 'export const f = (x: string) => eval(x)',
  'detect-new-buffer': 'export const f = (n: number) => new Buffer(n)',
  'detect-no-csrf-before-method-override':
    'declare const express: { csrf(): void; methodOverride(): void }\ndeclare const app: { use(m: unknown): void }\napp.use(express.csrf())\napp.use(express.methodOverride())',
  'detect-non-literal-fs-filename':
    "import fs from 'node:fs'\nexport const f = (n: string) => fs.readFile(n, () => 1)",
  'detect-non-literal-regexp': 'export const f = (x: string) => new RegExp(x)',
  'detect-non-literal-require': 'export const f = (x: string) => require(x)',
  'detect-possible-timing-attacks':
    "export function f(password: string) { if (password === 'secret') return 1; return 0 }",
  'detect-pseudoRandomBytes':
    "import crypto from 'node:crypto'\nexport const f = () => crypto.pseudoRandomBytes(5)",
  'detect-unsafe-regex': 'export const r = /(a+)+$/',
}

const securityProbes = (): Probe[] =>
  Object.entries(SECURITY_SOURCES).map(([name, source]) => ({
    rule: `security/${name}`,
    file: `src/shared/oxlint-probes/security-${name}.ts`,
    source,
  }))

const HOUSE_PROBES: Probe[] = [
  {
    // Fires on the plugin's own file, once a registered test file has no skip left (the test writes one).
    rule: 'test-quality/register',
    file: 'eslint-rules/test-quality.mjs',
    source: readFileSync(
      new URL('../../eslint-rules/test-quality.mjs', import.meta.url),
      'utf8',
    ),
  },
  {
    rule: 'local/cross-context-public-api',
    file: 'src/contexts/guest/rights/oxlint-probe.server.ts',
    source: "import '#/contexts/identity/domain/errors'\n",
  },
  {
    rule: 'boundaries/dependencies',
    file: 'scripts/ops/oxlint-probe.ts',
    source: "import '#/components/ui/button'\n",
  },
  {
    rule: 'boundaries/no-unknown-dependencies',
    file: 'src/routes/oxlint-probe-unknown.ts',
    source: "import '../../vitest.config'\n",
  },
  {
    rule: 'boundaries/no-unknown-files',
    file: 'scripts/.unclassified/oxlint-probe.ts',
    source: 'export {}\n',
  },
  {
    rule: 'local/queue-client-imports',
    file: 'src/contexts/reputation/sync/oxlint-probe-job.server.ts',
    source: "import { Queue } from 'bullmq'\nexport const control = Queue\n",
  },
  {
    rule: 'local/no-restricted-syntax',
    file: `${TS_DIR}/double-cast.ts`,
    source: DOUBLE_CAST,
  },
  {
    rule: 'local/no-restricted-syntax',
    file: 'src/routes/oxlint-probe-env.ts',
    source: 'export const env = process.env.REGION\n',
  },
  {
    rule: 'local/no-restricted-syntax',
    file: 'src/contexts/reputation/domain/oxlint-probe-clock.ts',
    source: 'export const now = new Date()\n',
  },
  // In an area named `testing` every file is exempt from the double-cast ban,
  // and keeps the domain selectors.
  {
    rule: 'local/no-restricted-syntax',
    file: 'src/contexts/testing/domain/oxlint-probe-clock.ts',
    source: 'export const now = Date.now()\n',
  },
  {
    rule: 'local/query-state',
    file: 'src/components/oxlint-probes/query-state.tsx',
    source: "useQuery({ queryKey: ['portals', 1] })\n",
  },
  {
    rule: 'local/query-state',
    file: 'src/contexts/identity/staff/ui/oxlint-query-state.tsx',
    source: "useQuery({ queryKey: ['portals', 1] })\n",
  },
  {
    rule: 'schema-writers/owner',
    file: 'src/contexts/identity/infrastructure/oxlint-probe-store.ts',
    source: 'export const w = (tx: any) => tx.update(replies).set({ body: 1 })\n',
  },
  {
    rule: 'source-policy/browser-server',
    file: 'src/client.tsx',
    source: "import { sign } from '#/shared/db/pool.server'\nexport const keep = sign\n",
  },
  {
    rule: 'source-policy/component-server',
    file: 'src/components/oxlint-probes/component-server.tsx',
    source: "import '#/contexts/property/server/properties'\n",
  },
  {
    rule: 'source-policy/component-filename',
    file: 'src/components/oxlint-probes/BadName.tsx',
    source: 'export const a = 1\n',
  },
  {
    rule: 'source-policy/system-scope',
    file: 'src/contexts/reputation/oxlint-probe-scope.ts',
    source: "import '#/shared/db/system-scope.server'\n",
  },
  {
    rule: 'test-quality/checks',
    file: 'src/shared/oxlint-probes/focused.test.ts',
    source: `${['it', 'only'].join('.')}('case', () => {})\n`,
  },
  {
    rule: 'max-lines',
    file: 'src/shared/oxlint-probes/long.ts',
    source: Array.from(
      { length: 801 },
      (_, index) => `export const v${index} = ${index}`,
    ).join('\n'),
  },
]

/**
 * What ESLint reported and Oxlint 1.98 does not, accepted and listed in
 * docs/standards.md ("Lint engine"): `rule` stays quiet on `source` at `file`.
 * When an Oxlint upgrade starts to report one, move it to a must-fire probe and
 * drop it from that list.
 */
export const KNOWN_GAPS: readonly Probe[] = [
  {
    rule: 'no-unused-vars',
    file: `${JS_DIR}/unused-import.d.mts`,
    source: "import type { UserConfig } from 'vite'\nexport {}\n",
  },
  {
    rule: 'no-unused-vars',
    file: `${TS_DIR}/unused-declaration.d.ts`,
    source: 'declare const unused: number\nexport {}\n',
  },
  {
    rule: 'typescript/no-duplicate-enum-values',
    file: `${TS_DIR}/signed-enum-values.ts`,
    source: 'export enum A { X = -1, Y = -1 }\nexport enum B { X = +1, Y = 1 }\n',
  },
  {
    rule: 'typescript/no-unnecessary-type-constraint',
    file: `${TS_DIR}/parenthesised-constraint.ts`,
    source: 'export const f = <T extends (unknown)>(a: T) => a\n',
  },
  {
    rule: 'no-array-constructor',
    file: `${TS_DIR}/optional-array-call.ts`,
    source: 'export const a = Array?.(1, 2)\n',
  },
]

/** One probe per rule id, all of them: the test adds up which ids the config turns on. */
export const MUST_FIRE: readonly Probe[] = [
  ...nativeProbes(),
  ...uiProbes(),
  ...restrictedImportProbes(),
  ...zodProbes(),
  ...reactHooksProbes(),
  ...tanstackProbes(),
  ...securityProbes(),
  ...HOUSE_PROBES,
]
