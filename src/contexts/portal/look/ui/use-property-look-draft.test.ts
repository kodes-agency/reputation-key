// A Property look draft belongs to the person editing it. The page's read is
// refreshed after every save, so a refresh must not overwrite the words or the
// languages being edited, and opening the page again starts from what the
// server holds.
//
// The hook is mounted under the page's own autosave provider.

import { act, createElement } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  PortalDraftAutosaveProvider,
  usePortalDraftAutosave,
} from '#/contexts/portal/editor/ui/portal-draft-autosave-context'
import { setupHookRoot } from '#/shared/testing/hook-root'
import type { PropertyLookProfile } from './property-look-types'
import type { PropertyLookSaves } from './use-property-look-draft'

const SAVED: PropertyLookProfile = {
  displayName: 'Property',
  primaryColor: '#EAD6A8',
  backgroundColor: '#1B1410',
  backgroundMode: 'auto',
  wordmark: 'Saved',
  defaultGuestLocales: ['en'],
}
const CHANGED_ELSEWHERE: PropertyLookProfile = {
  ...SAVED,
  wordmark: 'Changed elsewhere',
  defaultGuestLocales: ['de'],
}
/** Long enough that no autosave fires while a test runs; unmounting still flushes. */
const AUTOSAVE_DELAY_MS = 60_000

const saves = {
  saveLook: vi.fn(async () => SAVED),
  saveLocales: vi.fn(async () => ({ defaultGuestLocales: ['bg'] })),
} as unknown as PropertyLookSaves

const root = setupHookRoot()

describe('usePropertyLookDraft', () => {
  let usePropertyLookDraft: typeof import('./use-property-look-draft').usePropertyLookDraft
  let latest: ReturnType<typeof usePropertyLookDraft> | undefined
  let flush: () => Promise<void>
  let hasUnsaved: () => boolean

  beforeAll(async () => {
    ;({ usePropertyLookDraft } = await import('./use-property-look-draft'))
  })

  afterEach(() => {
    latest = undefined
  })

  function Probe({ profile }: Readonly<{ profile: PropertyLookProfile }>) {
    const autosave = usePortalDraftAutosave()
    flush = autosave.flush
    hasUnsaved = autosave.hasUnsaved
    latest = usePropertyLookDraft('property-1', profile, saves)
    return null
  }

  const showPage = (profile: PropertyLookProfile) =>
    root.render(
      createElement(PortalDraftAutosaveProvider, {
        delayMs: AUTOSAVE_DELAY_MS,
        children: createElement(Probe, { profile }),
      }),
    )

  function page() {
    if (!latest) throw new Error('the page has not rendered')
    return latest
  }

  const leavePage = root.unmount

  it.each([
    {
      edit: { guestLayout: 'poster' },
      revert: { guestLayout: 'heritage' },
      elsewhere: { ratingQuestion: 'appointment' },
    },
    {
      edit: { ratingQuestion: 'stay' },
      revert: { ratingQuestion: 'visit' },
      elsewhere: { guestLayout: 'studio' },
    },
  ] as const)(
    'reconciles $edit after a lost response even when the editor returns to the last confirmed value',
    async ({ edit, revert, elsewhere }) => {
      const original = {
        ...SAVED,
        guestLayout: 'heritage',
        ratingQuestion: 'visit',
      } as const
      await showPage(original)
      const save = vi.mocked(saves.saveLook).mockReset()
      save
        .mockRejectedValueOnce(new Error('response lost'))
        .mockRejectedValueOnce(new Error('still offline'))
        .mockResolvedValueOnce({ ...original, ...elsewhere })

      await act(async () => {
        page().setDraft(edit)
        await flush()
      })
      expect(page().state.status).toBe('error')
      await act(async () => {
        page().setDraft(revert)
        await flush()
      })
      expect(save.mock.calls[1]?.[0].data).toEqual({
        propertyId: 'property-1',
        ...revert,
      })
      expect(page().state.status).toBe('error')
      expect(hasUnsaved()).toBe(true)

      await act(async () => page().retry())
      expect(save.mock.calls[2]?.[0].data).toEqual({
        propertyId: 'property-1',
        ...revert,
      })
      expect(page().state.status).toBe('saved')
      expect(hasUnsaved()).toBe(false)
      expect(page().draft).toMatchObject({ ...revert, ...elsewhere })
    },
  )

  it('keeps the reverted layout in a question save queued during the failed request', async () => {
    await showPage({ ...SAVED, guestLayout: 'heritage', ratingQuestion: 'stay' })
    const save = vi.mocked(saves.saveLook).mockReset()
    save
      .mockImplementationOnce(async () => {
        page().setDraft({ guestLayout: 'heritage', ratingQuestion: 'visit' })
        throw new Error('response lost')
      })
      .mockResolvedValueOnce({
        ...SAVED,
        guestLayout: 'heritage',
        ratingQuestion: 'visit',
        wordmark: 'Other manager',
      })
    await act(async () => {
      page().setDraft({ guestLayout: 'poster' })
      await flush()
    })
    expect(save).toHaveBeenLastCalledWith({
      data: {
        propertyId: 'property-1',
        guestLayout: 'heritage',
        ratingQuestion: 'visit',
      },
    })
    expect(page().draft.wordmark).toBe('Other manager')
    expect(page().state.status).toBe('saved')
  })

  it('confirms a reverted wordmark and default languages without resending the presentation', async () => {
    await showPage({ ...SAVED, guestLayout: 'poster' })
    const save = vi.mocked(saves.saveLook).mockReset()
    const locales = vi.mocked(saves.saveLocales).mockReset()
    save
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...SAVED, guestLayout: 'studio' })
    locales
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ defaultGuestLocales: ['en'] })
    await act(async () => {
      page().setDraft({ wordmark: 'New' })
      page().setLocales(['bg'])
      await flush()
      page().setDraft({ wordmark: 'Saved' })
      page().setLocales(['en'])
      await flush()
    })
    expect(save.mock.calls[1]?.[0].data).toEqual({
      propertyId: 'property-1',
      accentColour: SAVED.primaryColor,
      backgroundMode: 'auto',
      wordmark: 'Saved',
    })
    expect(locales.mock.calls[1]?.[0].data).toEqual({
      propertyId: 'property-1',
      locales: ['en'],
    })
    expect(page().draft.guestLayout).toBe('studio')
    expect(page().state.status).toBe('saved')
  })

  it('preserves a space before the next word when typing pauses for autosave', async () => {
    await showPage(SAVED)
    const save = vi.mocked(saves.saveLook).mockReset()
    save
      .mockResolvedValueOnce({ ...SAVED, wordmark: 'Sea' })
      .mockResolvedValueOnce({ ...SAVED, wordmark: 'Sea View' })
    await act(async () => {
      page().setDraft({ wordmark: 'Sea ' })
      await flush()
    })
    expect(save.mock.calls[0]?.[0].data).toMatchObject({ wordmark: 'Sea' })
    await act(async () => {
      page().setDraft({ wordmark: page().draft.wordmark + 'View' })
      await flush()
    })
    expect(save.mock.calls[1]?.[0].data).toMatchObject({ wordmark: 'Sea View' })
  })

  it('adopts the other manager’s layout and leaves it out of the next wordmark save', async () => {
    await showPage({ ...SAVED, guestLayout: 'heritage' })
    const saved = { ...SAVED, guestLayout: 'poster', ratingQuestion: 'visit' } as const
    const save = vi.mocked(saves.saveLook).mockReset()
    save
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce({ ...saved, wordmark: 'AVELA' })

    await act(async () => {
      page().setDraft({ ratingQuestion: 'visit' })
      await flush()
    })
    expect(save).toHaveBeenCalledWith({
      data: { propertyId: 'property-1', ratingQuestion: 'visit' },
    })
    expect(page().draft.guestLayout).toBe('poster')

    await act(async () => {
      page().setDraft({ wordmark: 'AVELA' })
      await flush()
    })
    expect(save).toHaveBeenLastCalledWith({
      data: {
        propertyId: 'property-1',
        accentColour: SAVED.primaryColor,
        backgroundMode: SAVED.backgroundMode,
        wordmark: 'AVELA',
      },
    })
  })

  it('keeps new typing and a revised question while adopting the layout returned mid-edit', async () => {
    await showPage({ ...SAVED, guestLayout: 'heritage' })
    const save = vi.mocked(saves.saveLook).mockReset()
    save
      .mockImplementationOnce(async () => {
        page().setDraft({ wordmark: 'AVELA', ratingQuestion: 'stay' })
        return { ...SAVED, guestLayout: 'poster', ratingQuestion: 'visit' }
      })
      .mockResolvedValueOnce({
        ...SAVED,
        guestLayout: 'poster',
        ratingQuestion: 'stay',
        wordmark: 'AVELA',
      })

    await act(async () => {
      page().setDraft({ ratingQuestion: 'visit' })
      await flush()
    })
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith({
      data: {
        propertyId: 'property-1',
        accentColour: SAVED.primaryColor,
        backgroundMode: SAVED.backgroundMode,
        ratingQuestion: 'stay',
        wordmark: 'AVELA',
      },
    })
    expect(page().draft).toMatchObject({
      guestLayout: 'poster',
      ratingQuestion: 'stay',
      wordmark: 'AVELA',
    })
  })

  it('keeps the words and languages being edited when the read refreshes', async () => {
    await showPage(SAVED)
    await act(async () => page().setDraft({ wordmark: 'Still editing' }))
    await act(async () => page().setLocales(['bg']))

    await showPage(CHANGED_ELSEWHERE)

    expect(page().draft.wordmark).toBe('Still editing')
    expect(page().locales).toEqual(['bg'])
  })

  it('starts from what the server holds when the page is opened again', async () => {
    await showPage(SAVED)
    await act(async () => page().setDraft({ wordmark: 'Still editing' }))
    await leavePage()

    await showPage(CHANGED_ELSEWHERE)

    expect(page().draft.wordmark).toBe('Changed elsewhere')
    expect(page().locales).toEqual(['de'])
  })
})
