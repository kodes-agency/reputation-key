// A hard load of /properties/import-google/$importId renders the progress step
// on the server, in the container's zone (UTC), and hydrates it in the viewer's.
// "Last updated" printed with the runtime's own clock differed between the two,
// and React threw a hydration mismatch (#418). Rendering under two process zones
// stands in for the server and the browser: the markup must not differ.

import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ImportProgressDto,
  ImportProgressItemDto,
} from '#/contexts/integration/public-api'
import { GoogleImportProgressView } from './google-import-progress-view'

// A finished import links onward, and this markup is rendered with no router.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: Readonly<{ children: ReactNode }>) =>
    createElement('a', null, children),
}))

const processing: ImportProgressDto = {
  contractVersion: 3,
  importJobId: '10000000-0000-4000-8000-000000000001',
  requestId: '10000000-0000-4000-8000-000000000002',
  status: 'processing',
  totalCount: 4,
  processedCount: 2,
  counts: {
    pending: 2,
    processing: 0,
    imported: 2,
    relinked: 0,
    already_exists: 0,
    failed: 0,
    cancelled: 0,
  },
  items: [],
  canRetry: false,
  pollAfterMs: 2_000,
  purgeAt: null,
  updatedAt: '2026-08-12T10:00:00.000Z',
}

function renderProgress(progress: ImportProgressDto, isPollingError: boolean): string {
  return renderToStaticMarkup(
    createElement(GoogleImportProgressView, {
      progress,
      setupStep: () => createElement('h2', null, 'Set up properties'),
      isPollingError,
      isRefreshing: false,
      isCancelling: false,
      retryingItemId: null,
      onRefresh: () => undefined,
      onRetry: () => undefined,
      onCancel: () => undefined,
    }),
  )
}

function renderProgressIn(timeZone: string): string {
  vi.stubEnv('TZ', timeZone)
  return renderProgress(processing, false)
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('GoogleImportProgressView server render', () => {
  it('prints the same progress caption on the server and in a browser elsewhere', () => {
    const server = renderProgressIn('UTC')
    const browser = renderProgressIn('Europe/Sofia')

    expect(browser).toBe(server)
    expect(server).toContain('50% complete')
  })
})

/** Counts of a finished import; whatever is left out is zero. */
const finishedWith = (
  counts: Partial<ImportProgressDto['counts']>,
  status: ImportProgressDto['status'] = 'completed',
): ImportProgressDto => ({
  ...processing,
  status,
  processedCount: 4,
  counts: { ...processing.counts, pending: 0, imported: 0, ...counts },
  pollAfterMs: null,
})

const item = (
  index: number,
  status: ImportProgressItemDto['status'],
): ImportProgressItemDto => ({
  itemId: `item-${index}`,
  propertyName: `Harborline ${index}`,
  action: 'create',
  status,
  outcomeCode: null,
  messageKey: 'property_import.pending',
  retryable: false,
  retryRevision: 0,
  userAction: 'none',
  propertyId: status === 'imported' ? `property-${index}` : null,
  invalidProfileField: null,
})

describe('GoogleImportProgressView finished import', () => {
  it('says nothing about paused updates when the last status read failed', () => {
    const html = renderProgress(finishedWith({ imported: 4 }), true)

    expect(html).toContain('4 properties ready')
    expect(html).not.toContain('Live updates paused')
  })

  it.each([
    [{ imported: 58, failed: 1 }, '58 properties ready · 1 needs attention'],
    [{ imported: 1, failed: 1, cancelled: 1 }, '1 property ready · 2 need attention'],
    [
      { imported: 2, already_exists: 3, failed: 1 },
      '2 properties ready · 3 already linked · 1 needs attention',
    ],
    [
      { already_exists: 3, failed: 2 },
      '3 properties were already here · 2 need attention',
    ],
    [{ already_exists: 1, failed: 1 }, '1 property was already here · 1 needs attention'],
    [{ already_exists: 3 }, '3 properties were already here'],
    [{ failed: 2 }, 'No properties were imported.'],
  ])('sums up %o', (counts, sentence) => {
    const html = renderProgress(finishedWith(counts, 'completed_with_issues'), false)

    expect(html).toContain(`>${sentence}</p>`)
  })

  it('puts only what needs attention before the setup questions', () => {
    const items = Array.from({ length: 59 }, (_, index) =>
      item(index, index === 41 ? 'failed' : index === 7 ? 'cancelled' : 'imported'),
    )
    const html = renderProgress(
      {
        ...finishedWith(
          { imported: 57, failed: 1, cancelled: 1 },
          'completed_with_issues',
        ),
        items,
      },
      false,
    )

    const [beforeSetup, afterSetup] = html.split('Set up properties')
    expect(beforeSetup!.match(/<article/gu)).toHaveLength(2)
    expect(beforeSetup).toContain('Harborline 41')
    expect(beforeSetup).toContain('Harborline 7<')
    expect(afterSetup).toContain('Import details')
  })

  const stopped = (
    index: number,
    outcomeCode: ImportProgressItemDto['outcomeCode'] = 'user_cancelled',
  ): ImportProgressItemDto => ({ ...item(index, 'cancelled'), outcomeCode })

  it.each([
    {
      imported: 20,
      byPerson: 40,
      bySystem: 0,
      sentence: '20 properties ready · 40 canceled',
    },
    { imported: 1, byPerson: 1, bySystem: 0, sentence: '1 property ready · 1 canceled' },
    {
      imported: 2,
      byPerson: 3,
      bySystem: 1,
      sentence: '2 properties ready · 1 needs attention · 3 canceled',
    },
    { imported: 0, byPerson: 3, bySystem: 0, sentence: 'No properties were imported.' },
  ])('sums up "$sentence"', ({ imported, byPerson, bySystem, sentence }) => {
    const html = renderProgress(
      {
        ...finishedWith(
          { imported, cancelled: byPerson + bySystem },
          imported > 0 ? 'completed_with_issues' : 'cancelled',
        ),
        items: [
          ...Array.from({ length: imported }, (_, index) => item(index, 'imported')),
          ...Array.from({ length: byPerson }, (_, index) => stopped(100 + index)),
          ...Array.from({ length: bySystem }, (_, index) =>
            stopped(200 + index, 'authorization_changed'),
          ),
        ],
      },
      false,
    )

    expect(html).toContain(`>${sentence}</p>`)
  })

  it('leaves what the person cancelled to the import details', () => {
    const html = renderProgress(
      {
        ...finishedWith({ imported: 1, cancelled: 2 }, 'completed_with_issues'),
        items: [item(1, 'imported'), stopped(2), stopped(3, 'property_suspended')],
      },
      false,
    )

    const [beforeSetup, afterSetup] = html.split('Set up properties')
    expect(beforeSetup!.match(/<article/gu)).toHaveLength(1)
    expect(beforeSetup).toContain('Harborline 3')
    expect(afterSetup).toContain('Import details')
  })

  it.each([
    {
      other: [],
      counts: { cancelled: 1 },
      heading: 'Import stopped',
      pill: 'Stopped',
    },
    {
      other: [item(3, 'failed')],
      counts: { cancelled: 1, failed: 1 },
      heading: 'Import complete with issues',
      pill: 'Complete with issues',
    },
    {
      other: [stopped(3, 'authorization_changed')],
      counts: { cancelled: 2 },
      heading: 'Import complete with issues',
      pill: 'Complete with issues',
    },
  ])('heads a part-cancelled import "$heading"', ({ other, counts, heading, pill }) => {
    const items = [item(1, 'imported'), stopped(2), ...other]
    const html = renderProgress(
      {
        ...finishedWith({ imported: 1, ...counts }, 'completed_with_issues'),
        items,
      },
      false,
    )

    expect(html).toContain(`>${heading}</h2>`)
    expect(html).toContain(`>${pill}<`)
  })

  it('has one polite line that is empty until the import ends, then sums it up', () => {
    const line = /<p class="sr-only" aria-live="polite">([^<]*)<\/p>/u

    expect(renderProgress(processing, false).match(line)?.[1]).toBe('')
    expect(renderProgress(finishedWith({ imported: 4 }), false).match(line)?.[1]).toBe(
      'Import complete. 4 properties ready',
    )
  })
})
