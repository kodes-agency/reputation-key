import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { assertLocalToolExecutionIdentity } from '../config/local-tool-execution'

const ROOT = process.cwd()
const temporaryRoots: string[] = []

function artifactRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'repkey-production-artifact-'))
  temporaryRoots.push(root)
  return root
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('production artifact boundary', () => {
  it('fails closed unless the host seed supplies its exact execution identity', () => {
    expect(() => assertLocalToolExecutionIdentity({})).toThrow(
      /e2e host execution identity/u,
    )
    expect(() =>
      assertLocalToolExecutionIdentity({
        LOCAL_TOOL_EXECUTION_IDENTITY: 'production',
      }),
    ).toThrow(/e2e host execution identity/u)
    expect(() =>
      assertLocalToolExecutionIdentity({
        LOCAL_TOOL_EXECUTION_IDENTITY: 'repkey-local-stack-v1',
      }),
    ).not.toThrow()
  })

  it('accepts a serving artifact without host-only tooling', () => {
    const root = artifactRoot()
    writeFileSync(join(root, 'index.js'), 'export const service = "worker"\n')

    expect(() =>
      execFileSync(
        process.execPath,
        [join(ROOT, 'scripts/check-production-artifacts.mjs'), root],
        { cwd: ROOT, stdio: 'pipe' },
      ),
    ).not.toThrow()
  })

  it.each([
    ['forbidden executable name', 'seed-e2e-user.js', 'export {}\n'],
    [
      'operator-only command import',
      'index.js.map',
      JSON.stringify({
        sources: ['../scripts/ops/check-google-oauth.ts'],
      }),
    ],
    ['default credential', 'index.js', 'const password = "password123"\n'],
    [
      'CommonJS pino-pretty resolution in an ESM artifact',
      'index.mjs',
      "const pretty = require.resolve('pino-pretty')\n",
    ],
    [
      'Storybook source',
      'index.js.map',
      JSON.stringify({ sources: ['../src/components/ui/button.stories.tsx'] }),
    ],
  ])('rejects %s in a serving artifact', (_case, relativePath, contents) => {
    // @proof PRODUCTION_ARTIFACT_BOUNDARY#2
    const root = artifactRoot()
    const path = join(root, relativePath)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, contents)

    const result = spawnSync(
      process.execPath,
      [join(ROOT, 'scripts/check-production-artifacts.mjs'), root],
      { cwd: ROOT, encoding: 'utf8' },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Production artifact policy violation')
  })
})

/**
 * How the bundler marks the inlined manifest module. Rolldown 1.2 (vite 8.3)
 * wraps each module in `//#region <id>` … `//#endregion`; rolldown 1.3
 * (vite 8.4) puts a plain `// <id>` comment before it and the next module's
 * comment after it.
 */
type ModuleMarkers = 'region' | 'comment'

function manifestModule(assets: object, markers: ModuleMarkers): string {
  const literal = `var public_assets_data_default = ${JSON.stringify(assets, null, '\t')};`
  return markers === 'region'
    ? ['//#region #nitro/virtual/public-assets-data', literal, '//#endregion'].join('\n')
    : [
        '// #nitro/virtual/public-assets-data',
        literal,
        '// #nitro/virtual/public-assets-node',
      ].join('\n')
}

/**
 * A Nitro output as the node-server preset bundles it: the public-asset
 * manifest is inlined into a server chunk, each entry's `path` relative to
 * `server/`. Nitro answers a listed id by reading that path.
 */
function nitroOutput(
  listedIds: readonly string[],
  publicFiles: readonly string[],
  {
    manifestChunk = true,
    markers = 'region',
  }: Readonly<{ manifestChunk?: boolean; markers?: ModuleMarkers }> = {},
): string {
  const assets = Object.fromEntries(
    listedIds.map((id) => [id, { type: 'text/javascript', path: `../public${id}` }]),
  )
  return nitroOutputWith(
    manifestChunk ? manifestModule(assets, markers) : '',
    publicFiles,
  )
}

/** A Nitro output whose server chunk starts with `chunk`, exactly as given. */
function nitroOutputWith(chunk: string, publicFiles: readonly string[]): string {
  const root = artifactRoot()
  mkdirSync(join(root, 'server'), { recursive: true })
  writeFileSync(join(root, 'server/index.mjs'), `${chunk}\nexport {}\n`)
  for (const file of publicFiles) {
    mkdirSync(join(root, 'public', file, '..'), { recursive: true })
    writeFileSync(join(root, 'public', file), 'export {}\n')
  }
  mkdirSync(join(root, 'public'), { recursive: true })
  return root
}

function checkArtifacts(...args: readonly string[]) {
  return spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/check-production-artifacts.mjs'), ...args],
    { cwd: ROOT, encoding: 'utf8' },
  )
}

describe('Nitro public-asset manifest', () => {
  it('accepts a manifest whose every entry exists in the public directory', () => {
    const root = nitroOutput(
      ['/assets/app.js', '/robots.txt'],
      ['assets/app.js', 'robots.txt'],
    )

    const result = checkArtifacts(root)

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it('rejects an entry whose file the build deleted, which Nitro would answer with a 500', () => {
    // The 2026-09-29 alert burst: client source maps were listed, then deleted.
    const root = nitroOutput(['/assets/app.js', '/assets/app.js.map'], ['assets/app.js'])

    const result = checkArtifacts(root)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      'public asset /assets/app.js.map is listed but ../public/assets/app.js.map does not exist',
    )
  })

  it('fails closed when a Nitro output carries no readable public-asset manifest', () => {
    const root = nitroOutput([], ['assets/app.js'], { manifestChunk: false })

    const result = checkArtifacts(root)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('no Nitro public-asset manifest found')
  })

  it('reads the manifest from rolldown 1.3 output, which marks modules with plain comments', () => {
    const root = nitroOutput(
      ['/assets/app.js', '/robots.txt'],
      ['assets/app.js', 'robots.txt'],
      { markers: 'comment' },
    )

    const result = checkArtifacts(root)

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it('still rejects a listed file the build deleted when the output is rolldown 1.3', () => {
    const root = nitroOutput(
      ['/assets/app.js', '/assets/app.js.map'],
      ['assets/app.js'],
      { markers: 'comment' },
    )

    const result = checkArtifacts(root)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      'public asset /assets/app.js.map is listed but ../public/assets/app.js.map does not exist',
    )
  })

  it('reports a rolldown 1.3 manifest it cannot parse as unreadable', () => {
    const root = nitroOutputWith(
      [
        '// #nitro/virtual/public-assets-data',
        'var public_assets_data_default = {',
        "\t'/assets/app.js': { path: '../public/assets/app.js' }",
        '};',
      ].join('\n'),
      ['assets/app.js'],
    )

    const result = checkArtifacts(root)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('unreadable Nitro public-asset manifest')
  })

  it('does not take an object that opens after other code for the manifest', () => {
    const other = { '/assets/app.js': { path: '../public/assets/app.js' } }
    const root = nitroOutputWith(
      [
        '// #nitro/virtual/public-assets-data',
        'const unrelated = 1;',
        `var other = ${JSON.stringify(other, null, '\t')};`,
      ].join('\n'),
      ['assets/app.js'],
    )

    const result = checkArtifacts(root)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('no Nitro public-asset manifest found')
  })
})

/** A bundle and the source map that names what was bundled into it. */
function bundleWithMap(directory: string, sources: readonly string[]): void {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'index.js'), 'export const service = "worker"\n')
  writeFileSync(join(directory, 'index.js.map'), JSON.stringify({ sources }))
}

// The forbidden-source rules read source maps and nothing else, so a tree
// with no map passes them without their having looked at anything. That is
// what the image build gave them: it deleted every map in the command before
// the check. A caller that knows where maps must be says so.
describe('forbidden-source rules need a source map to read', () => {
  it('pass a tree with no map when none is required, and say they read none', () => {
    const root = artifactRoot()
    writeFileSync(join(root, 'index.js'), 'export const service = "worker"\n')

    const result = checkArtifacts(root)

    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/ files=1 source-maps=0\n$/u)
  })

  it('fail a required directory that holds no map', () => {
    const root = artifactRoot()
    writeFileSync(join(root, 'index.js'), 'export const service = "worker"\n')

    const result = checkArtifacts('--require-source-maps', root, root)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      'no source map names a source here, so the forbidden-source rules read nothing',
    )
  })

  it('fail a required directory whose only map names no source', () => {
    const root = artifactRoot()
    bundleWithMap(root, [])

    const result = checkArtifacts('--require-source-maps', root, root)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('no source map names a source here')
  })

  it("hold each required directory to its own maps, not to a sibling's", () => {
    const root = artifactRoot()
    bundleWithMap(join(root, 'worker'), ['../src/worker/index.ts'])
    mkdirSync(join(root, 'client-source-maps'))

    const result = checkArtifacts(
      '--require-source-maps',
      join(root, 'worker'),
      '--require-source-maps',
      join(root, 'client-source-maps'),
      root,
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('client-source-maps: no source map names a source')
    expect(result.stderr).not.toContain('worker: no source map names a source')
  })

  it('accept required directories that each carry a map, and count what was read', () => {
    const root = artifactRoot()
    bundleWithMap(join(root, 'worker'), ['../src/worker/index.ts'])
    bundleWithMap(join(root, 'client-source-maps'), ['../src/client.tsx'])

    const result = checkArtifacts(
      '--require-source-maps',
      join(root, 'worker'),
      '--require-source-maps',
      join(root, 'client-source-maps'),
      root,
    )

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/ files=4 source-maps=2\n$/u)
  })

  it('refuse a requirement that names no directory', () => {
    const root = artifactRoot()
    bundleWithMap(root, ['../src/worker/index.ts'])

    const result = checkArtifacts(root, '--require-source-maps')

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('--require-source-maps needs a directory')
  })
})
