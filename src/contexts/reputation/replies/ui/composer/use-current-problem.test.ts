import { createElement, useEffect } from 'react'
import { describe, expect, it } from 'vitest'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { useCurrentProblem } from './use-current-problem'

const FAILED = 'Templates could not be loaded. Try again.'

const page = setupHookRoot()
let shown: string | null = null

function Line({ problem, newer }: { problem: string | null; newer: boolean }) {
  const current = useCurrentProblem(problem, newer)
  useEffect(() => {
    shown = current
  })
  return null
}

async function show(problem: string | null, newer: boolean): Promise<string | null> {
  await page.render(createElement(Line, { problem, newer }))
  return shown
}

describe('useCurrentProblem', () => {
  it('keeps a problem while nothing newer begins', async () => {
    expect(await show(null, false)).toBeNull()
    expect(await show(FAILED, false)).toBe(FAILED)
    expect(await show(FAILED, false)).toBe(FAILED)
  })

  it('drops a problem once something newer begins, also after that has ended', async () => {
    expect(await show(FAILED, false)).toBe(FAILED)
    expect(await show(FAILED, true)).toBeNull()
    expect(await show(FAILED, false)).toBeNull()
  })

  it('shows a problem that comes while the other thing still stands', async () => {
    expect(await show(null, true)).toBeNull()
    expect(await show(FAILED, true)).toBe(FAILED)
  })

  it('shows the same words again when the tool fails again', async () => {
    await show(FAILED, false)
    expect(await show(FAILED, true)).toBeNull()
    expect(await show(null, true)).toBeNull()
    expect(await show(FAILED, true)).toBe(FAILED)
  })
})
