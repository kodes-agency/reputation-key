// A logo answer touches only the logo: a focal point moved while it was on its
// way stays where it was moved.

import { act, createElement } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PropertyLookMedia } from '#/contexts/portal/application/portal-management-contracts'
import {
  PortalDraftAutosaveProvider,
  usePortalDraftAutosave,
} from '#/contexts/portal/editor/ui/portal-draft-autosave-context'
import { setupHookRoot } from '#/shared/testing/hook-root'
import type { usePropertyLookMedia as UsePropertyLookMedia } from './use-property-look-media'

const hero = (focalX: number, focalY: number) => ({
  assetId: 'hero-1',
  url: '/hero',
  width: 2000,
  height: 1200,
  focalX,
  focalY,
})
const logo = { assetId: 'logo-1', url: '/logo', width: 200, height: 80 }

const INITIAL: PropertyLookMedia = { hero: hero(0.5, 0.5), logo: null }

const root = setupHookRoot()

describe('usePropertyLookMedia', () => {
  let useMedia: typeof UsePropertyLookMedia
  let latest: ReturnType<typeof UsePropertyLookMedia> | undefined

  beforeAll(async () => {
    ;({ usePropertyLookMedia: useMedia } = await import('./use-property-look-media'))
  })
  afterEach(async () => {
    latest = undefined
  })

  it('saves a move back to the original point when the first response was lost', async () => {
    let autosave!: ReturnType<typeof usePortalDraftAutosave>
    let stored = INITIAL
    const saveHero = vi.fn(
      async ({ data }: { data: { focalX: number; focalY: number } }) => {
        stored = { ...stored, hero: hero(data.focalX, data.focalY) }
        if (data.focalX === 0.6) throw new Error('response lost')
        return { media: stored }
      },
    )
    function Probe() {
      autosave = usePortalDraftAutosave()
      latest = useMedia('property-1', INITIAL, { saveHero, saveLogo: vi.fn() } as never)
      return null
    }
    await root.render(
      createElement(PortalDraftAutosaveProvider, {
        delayMs: 60_000,
        children: createElement(Probe),
      }),
    )

    await act(async () => {
      latest!.moveFocal({ x: 0.6, y: 0.5 })
      await autosave.flush()
    })
    expect(stored.hero?.focalX).toBe(0.6)
    expect(autosave.hasUnsaved()).toBe(true)
    await act(async () => {
      latest!.moveFocal({ x: 0.5, y: 0.5 })
      await autosave.flush()
    })
    expect(saveHero).toHaveBeenCalledTimes(2)
    expect(stored).toEqual(INITIAL)
    expect(autosave.hasUnsaved()).toBe(false)
  })

  it('keeps a focal point moved while the logo was being saved', async () => {
    let answer: (media: PropertyLookMedia) => void = () => undefined
    const saves = {
      saveHero: vi.fn(),
      saveLogo: vi.fn(
        () =>
          new Promise<{ media: PropertyLookMedia }>((resolve) => {
            answer = (media) => resolve({ media })
          }),
      ),
    }
    function Probe() {
      latest = useMedia('property-1', INITIAL, saves as never)
      return null
    }
    await root.render(
      createElement(PortalDraftAutosaveProvider, {
        delayMs: 60_000,
        children: createElement(Probe),
      }),
    )

    let saving!: Promise<void>
    await act(async () => {
      saving = latest!.saveLogo('logo-1')
    })
    await act(async () => latest!.moveFocal({ x: 0.2, y: 0.8 }))
    await act(async () => {
      // The answer carries the photograph as it was when the request left.
      answer({ hero: hero(0.5, 0.5), logo })
      await saving
    })

    expect(latest!.media.logo).toEqual(logo)
    expect(latest!.media.hero).toMatchObject({ focalX: 0.2, focalY: 0.8 })
  })
})
