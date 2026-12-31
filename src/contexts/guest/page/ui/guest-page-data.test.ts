import { QueryClient } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import {
  noteFailureAction,
  publicPortalQuery,
  type GuestPageData,
} from './guest-page-data'
import {
  EN_PACK,
  IMMERSIVE,
  RATED,
  TOKEN,
} from './public-portal/immersive/__fixtures__/immersive-public-portal-fixtures'
import * as copyLoader from './public-portal/language-packs/load-guest-copy'

it('separates obsolete code, changed eligibility, local corrections and uncertain sends', () => {
  const refusal = (code: string, status: number) =>
    noteFailureAction(
      new ServerFunctionError('GuestResponseError', 'Failed', code, status),
    )
  expect(noteFailureAction(new Error('Unknown server function'))).toBe('reload')
  expect(noteFailureAction({ code: 'stale_client', status: 409 })).toBe('reload')
  expect(refusal('unavailable', 404)).toBe('refresh')
  expect(refusal('feedback_not_eligible', 400)).toBe('refresh')
  expect(refusal('already_deleted', 409)).toBe('refresh')
  expect(refusal('invalid_input', 400)).toBe('edit')
  expect(refusal('text_too_long', 400)).toBe('edit')
  expect(refusal('no_content', 400)).toBe('edit')
  expect(refusal('rate_limited', 429)).toBe('edit')
  expect(refusal('feedback_already_submitted', 400)).toBe('confirm')
  expect(refusal('internal_error', 500)).toBe('confirm')
  expect(noteFailureAction(new Error('Not Found'))).toBe('confirm')
  expect(noteFailureAction(new TypeError('Failed to fetch'))).toBe('confirm')
})

const page: GuestPageData = {
  portal: {
    name: 'Lobby',
    organizationName: 'Avela Resort',
    description: null,
    heroImageUrl: null,
  },
  links: [],
  reviewGateway: {
    skipPrivateRating: false,
    privateFeedbackThreshold: 3,
    googleReview: { status: 'available' },
  },
  localization: {
    selectedLocale: 'en',
    primaryLocale: 'en',
    availableLocales: ['en', 'bg'],
    languagePackVersion: EN_PACK.version,
  },
  pack: EN_PACK,
  immersive: IMMERSIVE,
  guestSession: { csrfNonce: 'first' },
  servedAt: '2026-10-01T12:00:00.000Z',
  response: RATED,
  responseForm: { availability: 'available' },
  fontSet: 'guest',
}

async function refresh(localization: GuestPageData['localization']) {
  const client = new QueryClient()
  const { pack: _pack, ...payload } = page
  const query = publicPortalQuery(
    async () => ({
      ...payload,
      localization,
      guestSession: { csrfNonce: 'next' },
      response: null,
    }),
    TOKEN,
  )
  client.setQueryData<GuestPageData>(query.queryKey, page)
  return client.fetchQuery({ ...query, staleTime: 0 })
}

it('refreshes the session and receipt without downloading the same language again', async () => {
  const loader = vi
    .spyOn(copyLoader, 'loadGuestPortalCopy')
    .mockRejectedValue(new Error('Offline'))
  try {
    await expect(refresh(page.localization)).resolves.toMatchObject({
      pack: EN_PACK,
      guestSession: { csrfNonce: 'next' },
      response: null,
    })
  } finally {
    loader.mockRestore()
  }
})

it('respects a changed language and rejects a mismatched pack on refresh', async () => {
  const bg = { ...page.localization, selectedLocale: 'bg' } as const
  await expect(
    refresh({ ...bg, languagePackVersion: 'guest-ui-bg-v2' }),
  ).resolves.toMatchObject({ pack: { locale: 'bg' } })
  await expect(refresh(bg)).rejects.toThrow('language pack do not match')
  await expect(
    refresh({ ...page.localization, languagePackVersion: 'guest-ui-en-v1' }),
  ).rejects.toThrow('language pack do not match')
})
