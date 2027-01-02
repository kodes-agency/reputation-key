import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { GoogleConnectionDto } from '#/contexts/integration/public-api'
import { selectValues } from '#/shared/testing/select-values'
import { GoogleAccountSelector } from './google-account-selector'

const connection = (
  id: string,
  status: GoogleConnectionDto['status'],
): GoogleConnectionDto => ({
  id,
  organizationId: 'org-1',
  accountEmail: `${id}@example.com`,
  scopes: [],
  connectedBy: 'user-1',
  status,
  createdAt: new Date('2026-11-01T10:00:00Z'),
  updatedAt: new Date('2026-11-01T10:00:00Z'),
})

const chosen = (value: string | undefined) =>
  selectValues(
    renderToStaticMarkup(
      createElement(GoogleAccountSelector, {
        connections: [
          connection('front-desk', 'active'),
          connection('owner', 'reauth_required'),
        ],
        value,
        onValueChange: vi.fn(),
      }),
    ),
  )

describe('the Google account of an import, as the server sends it', () => {
  it('names the chosen account, with what keeps it from working', () => {
    expect(chosen('front-desk')).toEqual(['front-desk@example.com'])
    expect(chosen('owner')).toEqual(['owner@example.com — Reconnect required'])
  })

  it('asks for an account while none is chosen', () => {
    expect(chosen(undefined)).toEqual(['Select Google account'])
  })

  it('stays empty for an account that is no longer connected', () => {
    expect(chosen('former')).toEqual([''])
  })
})
