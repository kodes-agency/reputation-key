// The Guest voice route's detail against a real query client: one automatic page repair
// per opening of a target, what a refreshed page can still hold (settled here with no
// second read), a bookmark the server decides, a marked failure's retry, the repair
// forgotten on close or another target, and withdrawals answered by a detail.
import { act, createElement, type ComponentProps } from 'react'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GUEST_VOICE_CONTRACT,
  guestVoicePageKey,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoicePageRead,
} from '#/contexts/ai/guest-voice/contracts'
import { withoutInboxSearch } from '#/contexts/ai/guest-voice/guest-voice-interactive.contracts'
import type { GuestVoicePageEntry } from '#/contexts/ai/guest-voice/guest-voice-reads.contracts'
import {
  fixtureId,
  PROPERTY_ID,
} from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-build'
import {
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_PREPARING,
  CHECK_IN_WAITING,
  checkInDetail,
  HAMPTON_READ,
} from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { GuestVoiceRouteDetails } from './-guest-voice-route-details'

const server = vi.hoisted(() => ({ detail: vi.fn() }))
vi.mock('./-guest-voice-fns', () => ({
  guestVoiceFns: {
    getGuestVoicePage: vi.fn(),
    getGuestVoiceDetail: server.detail,
    getGuestVoiceGoogle: vi.fn(),
  },
}))

type Props = ComponentProps<typeof GuestVoiceRouteDetails>
type Extras = Parameters<Props['children']>[0]

const root = setupHookRoot()
const SCOPE = { readerId: 'reader-1', organizationId: 'organization-1' }
const PAGE_KEY = guestVoicePageKey({ ...SCOPE, propertyId: PROPERTY_ID, range: 'auto' })

const TOPIC: GuestVoiceDetailTarget = { kind: 'topic', topic: 'staff_service' }
const ISSUE: GuestVoiceDetailTarget = {
  kind: 'issue',
  issueId: fixtureId('a', 1),
  sense: 'complaint',
}
/** A serious-report group the full page lists; `CHECK_IN_ELEVEN_GROUPS` does not. */
const LISTED: GuestVoiceDetailTarget = {
  kind: 'concern',
  issueId: fixtureId('a', 12),
  reason: 'safety',
}
/** A group the full page never lists: a bookmark. */
const UNLISTED: GuestVoiceDetailTarget = {
  kind: 'concern',
  issueId: fixtureId('a', 11),
  reason: 'safety',
}

const marked = (status: string, extra: object = {}) =>
  ({ contract: GUEST_VOICE_CONTRACT, status, ...extra }) as GuestVoiceDetailResult
const REFRESH = marked('refresh_required')

let client: QueryClient
let extras: Extras
let props: Props

/** The accepted page read `readNumber` as the reader leaves it in the cache. */
function accept(page: GuestVoicePageRead, readNumber: number) {
  const entry: GuestVoicePageEntry = { readNumber, page: structuredClone(page) }
  client.setQueryData(PAGE_KEY, entry)
  return { page: entry.page, readNumber }
}

async function render(next: Partial<Props> = {}) {
  props = { ...props, ...next }
  await root.render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(GuestVoiceRouteDetails, props),
    ),
  )
  await root.flush()
}

const read = () => extras.drawer?.read
const pageEntry = () => client.getQueryData<GuestVoicePageEntry>(PAGE_KEY)

beforeEach(() => {
  server.detail.mockReset()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  props = {
    scope: SCOPE,
    propertyId: PROPERTY_ID,
    range: 'auto',
    ...accept(HAMPTON_READ, 1),
    pageFetching: false,
    busy: false,
    target: TOPIC,
    onTargetChange: vi.fn(),
    refreshPage: vi.fn(),
    children: (value) => {
      extras = value
      return null
    },
  }
})

describe('after a completed page repair', () => {
  it.each([
    ['still preparing', CHECK_IN_PREPARING],
    ['with counts only', CHECK_IN_WAITING],
  ])(
    'settles an issue or topic as not found on a page %s, however the year qualifies',
    async (_, refreshed) => {
      // The year qualifies: only the full page shows patterns.
      expect('coverage' in refreshed && refreshed.coverage.annual.status).toBe(
        'qualified',
      )
      server.detail.mockResolvedValueOnce(REFRESH)
      await render()
      expect(props.refreshPage).toHaveBeenCalledOnce()
      expect(read()?.status).toBe('revalidating')

      await render(accept(refreshed, 2))
      expect(read()?.status).toBe('not_found')
      // No second detail read, and no further page read.
      expect(server.detail).toHaveBeenCalledOnce()
      expect(props.refreshPage).toHaveBeenCalledOnce()
    },
  )

  it('reads the detail again when the refreshed page still draws patterns', async () => {
    server.detail
      .mockResolvedValueOnce(REFRESH)
      .mockResolvedValueOnce(checkInDetail(TOPIC))
    await render()
    await render(accept(HAMPTON_READ, 2))
    expect(server.detail).toHaveBeenCalledTimes(2)
    expect(read()?.status).toBe('ready')
    expect(props.refreshPage).toHaveBeenCalledOnce()
  })

  it('settles a listed serious-report group the refreshed page no longer lists', async () => {
    server.detail.mockResolvedValueOnce(REFRESH)
    await render({ target: LISTED })
    expect(props.refreshPage).toHaveBeenCalledOnce()
    await render(accept(CHECK_IN_ELEVEN_GROUPS, 2))
    expect(read()?.status).toBe('not_found')
    expect(server.detail).toHaveBeenCalledOnce()
  })

  it('leaves a group the page never listed (a bookmark) to the server', async () => {
    server.detail
      .mockResolvedValueOnce(REFRESH)
      .mockResolvedValueOnce(marked('not_found'))
    await render({ target: UNLISTED })
    await render(accept(HAMPTON_READ, 2))
    expect(server.detail).toHaveBeenCalledTimes(2)
    expect(read()?.status).toBe('not_found')
    expect(props.refreshPage).toHaveBeenCalledOnce()
  })
})

describe('before any repair', () => {
  it('reads a direct bookmark on a page without patterns: the server decides', async () => {
    server.detail.mockResolvedValueOnce(marked('preparing'))
    await render(accept(CHECK_IN_PREPARING, 1))
    expect(server.detail).toHaveBeenCalledOnce()
    expect(read()?.status).toBe('preparing')
    expect(props.refreshPage).not.toHaveBeenCalled()
  })

  it('offers Try again for a marked failure, which reads the detail again', async () => {
    server.detail
      .mockResolvedValueOnce(marked('failed', { reason: 'source' }))
      .mockResolvedValueOnce(checkInDetail(TOPIC))
    await render()
    const failed = read()
    expect(failed).toMatchObject({ status: 'error', reload: false, retrying: false })
    if (failed?.status !== 'error') throw new Error('Expected the error variant')
    await act(async () => failed.onRetry())
    await root.flush()
    expect(server.detail).toHaveBeenCalledTimes(2)
    expect(read()?.status).toBe('ready')
  })
})

describe('the repair of an opened target', () => {
  /** Use the one repair, then disagree again on the refreshed page: `changed`. */
  async function exhaustRepair() {
    server.detail.mockResolvedValue(REFRESH)
    await render()
    await render(accept(HAMPTON_READ, 2))
    expect(read()?.status).toBe('changed')
    expect(props.refreshPage).toHaveBeenCalledOnce()
  }

  it('is forgotten on close: reopening repairs once more', async () => {
    await exhaustRepair()
    await render({ target: null })
    await render({ target: TOPIC })
    expect(props.refreshPage).toHaveBeenCalledTimes(2)
    expect(read()?.status).toBe('revalidating')
  })

  it('is forgotten on another target: switching back repairs once more', async () => {
    await exhaustRepair()
    await render({ target: ISSUE })
    // The other target uses its own repair.
    expect(props.refreshPage).toHaveBeenCalledTimes(2)
    await render({ target: TOPIC })
    expect(props.refreshPage).toHaveBeenCalledTimes(3)
  })

  it('reads the page once per press of Try again after a second disagreement', async () => {
    await exhaustRepair()
    const changed = read()
    if (changed?.status !== 'changed') throw new Error('Expected the changed variant')
    await act(async () => changed.onRetry())
    await root.flush()
    expect(props.refreshPage).toHaveBeenCalledTimes(2)
  })
})

describe('a detail that withdraws', () => {
  it.each([
    ['refused evidence', withoutInboxSearch(checkInDetail(ISSUE)), ISSUE],
    ['a refusal at the top of a topic', withoutInboxSearch(checkInDetail(TOPIC)), TOPIC],
    [
      'a refusal on an answer needing repair',
      marked('refresh_required', { inboxSearch: 'denied' }),
      TOPIC,
    ],
  ])(
    'strips search from the cached page at once, keeping its read number, for %s',
    async (_, answer, target) => {
      server.detail.mockResolvedValueOnce(answer)
      await render({ target })
      expect(extras.newerSearchRefusal).toBe(true)
      const entry = pageEntry()
      expect(entry?.readNumber).toBe(1)
      expect(entry?.page).toMatchObject({
        inboxSearch: 'denied',
        staffPraise: { inboxHref: null },
      })
      // Closing keeps the withdrawal: only a newer page read can lift it.
      await render({ target: null })
      expect(extras.newerSearchRefusal).toBe(true)
    },
  )

  it('hides the property behind the disabled answer when analysis is off', async () => {
    const view = new QueryObserver(client, { queryKey: PAGE_KEY, enabled: false })
    const leave = view.subscribe(() => undefined)
    server.detail.mockResolvedValueOnce(marked('disabled'))
    await render()
    expect(pageEntry()).toEqual({
      readNumber: 1,
      page: { contract: GUEST_VOICE_CONTRACT, status: 'disabled' },
    })
    await render({ page: pageEntry()!.page })
    expect(extras.drawer).toBeUndefined()
    expect(props.refreshPage).not.toHaveBeenCalled()
    leave()
  })
})
