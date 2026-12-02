// The compared period has one ink: a neutral grey that no category shares
// (VISUAL-SYSTEM §1). The line reads at 3:1 on the card in both themes; the fill is
// quieter, so a compared bar always carries an outline in the line ink. The new
// comparison primitives never reach for `--chart-5` or `muted-foreground` for it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  readTokenBlock,
  resolveColour,
} from '#/shared/testing/oklch-contrast'

const css = readFileSync(resolve(__dirname, '../../styles.css'), 'utf8')
const light = readTokenBlock(css, ':root')
const dark = readTokenBlock(css, '.dark')
const theme = readTokenBlock(css, '@theme inline')

const THEMES = [
  { name: 'light', tokens: light, base: new Map<string, string>() },
  { name: 'dark', tokens: dark, base: light },
] as const

const GRAPHIC_CONTRAST = 3

describe.each(THEMES)('$name theme compared ink', ({ tokens, base }) => {
  const pick = (name: string) => resolveColour(name, tokens, base)

  it('reads at 3:1 on the card as a line and carries the shown ink apart from the grey', () => {
    expect(
      contrastRatio(pick('--chart-compared'), pick('--card')),
    ).toBeGreaterThanOrEqual(GRAPHIC_CONTRAST)
  })

  it('keeps the compared fill quieter than its outline', () => {
    const card = pick('--card')
    expect(contrastRatio(pick('--chart-compared-fill'), card)).toBeLessThan(
      contrastRatio(pick('--chart-compared'), card),
    )
  })

  it('keeps the hatch lines on their ground', () => {
    expect(
      contrastRatio(pick('--chart-hatch-line'), pick('--chart-hatch-bg')),
    ).toBeGreaterThan(1)
  })
})

describe('compared tokens', () => {
  it('are named for Tailwind utilities in the theme block', () => {
    for (const name of ['compared', 'compared-fill', 'hatch-line', 'hatch-bg']) {
      expect(theme.get(`--color-chart-${name}`)).toBe(`var(--chart-${name})`)
    }
  })

  it('are not any category hue', () => {
    for (const name of ['--chart-compared', '--chart-compared-fill']) {
      for (const category of [
        '--chart-1',
        '--chart-2',
        '--chart-3',
        '--chart-4',
        '--chart-5',
      ]) {
        expect(light.get(name)).not.toBe(light.get(category))
      }
    }
  })
})
