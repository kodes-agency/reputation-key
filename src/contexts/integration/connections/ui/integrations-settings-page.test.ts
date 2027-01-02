import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Action } from '#/components/hooks/use-action'
import type { ConnectionUsage } from '../contracts'
import type {
  GoogleAuthUrlInput,
  GoogleConnectionDto,
} from '#/contexts/integration/public-api'
import { IntegrationsSettingsPage } from './integrations-settings-page'

type AuthorizeInput = Readonly<{ data: GoogleAuthUrlInput }>
type DisconnectInput = Readonly<{ data: Readonly<{ connectionId: string }> }>

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: vi.fn() }),
  // An account's properties link onward, and this markup is rendered with no router.
  createLink: () => (props: Readonly<{ children?: ReactNode }>) =>
    createElement('a', null, props.children),
}))

function action<TInput, TOutput>(output: TOutput): Action<TInput, TOutput> {
  return Object.assign(async (_input: TInput) => output, {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  })
}

function connection(status: GoogleConnectionDto['status']): GoogleConnectionDto {
  return {
    id: 'connection-7',
    organizationId: 'organization-1',
    accountEmail: null,
    scopes: [],
    connectedBy: 'user-1',
    status,
    createdAt: new Date('2026-08-27T00:00:00Z'),
    updatedAt: new Date('2026-08-27T00:00:00Z'),
  }
}

const renderPageWith = (
  connections: readonly GoogleConnectionDto[],
  usage?: readonly ConnectionUsage[] | null,
) =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(IntegrationsSettingsPage, {
        connections,
        usage,
        connectGoogle: action<AuthorizeInput, { url: string }>({
          url: 'https://accounts.google.test/oauth',
        }),
        disconnectGoogle: action<DisconnectInput, { connection: GoogleConnectionDto }>({
          connection: connection('disconnected'),
        }),
      }),
    ),
  )

const renderPage = (status: GoogleConnectionDto['status']) =>
  renderPageWith([connection(status)])

describe('IntegrationsSettingsPage Google reauthorization', () => {
  it('gently offers reauthorization when the connection needs fresh permission', () => {
    const html = renderPage('reauth_required')

    expect(html).toContain('Needs attention')
    expect(html).toContain('Google needs your permission again')
    expect(html).toContain('Reauthorize')
  })

  it('does not offer reauthorization for an active connection', () => {
    expect(renderPage('active')).not.toContain('Reauthorize')
  })
})

// One button starts every Google authorization (UI consistency scan: FORM-13, ACT-09):
// the same wording and glyph where there is no account and where there is one already.
describe('IntegrationsSettingsPage Google connect', () => {
  it('offers "Connect Google" when no account is connected', () => {
    const html = renderPageWith([])

    expect(html).toContain('>Connect Google<')
    expect(html).not.toContain('Connect another account')
  })

  it('offers "Connect another account" beside an account that is connected', () => {
    const html = renderPage('active')

    expect(html).toContain('>Connect another account<')
    expect(html).not.toContain('>Connect Google<')
  })

  it('does not rename the button while it connects, and has no second wording', () => {
    for (const html of [renderPageWith([]), renderPage('active')]) {
      expect(html).not.toContain('Connecting…')
      expect(html).not.toContain('Connect Google Account')
    }
  })

  it('draws the reauthorization as the same button, not a bespoke one', () => {
    const html = renderPage('reauth_required')

    expect(html).toMatch(
      /<button[^>]*data-variant="outline"[^>]*>(?:(?!<\/button>).)*Reauthorize/u,
    )
  })
})

describe('IntegrationsSettingsPage account order', () => {
  const account = (status: GoogleConnectionDto['status']): GoogleConnectionDto => ({
    ...connection(status),
    id: `connection-${status}`,
    accountEmail: `${status}@harborline.test`,
  })

  it('folds a disconnected account away, below the connected one', () => {
    const html = renderPageWith([account('disconnected'), account('active')])

    expect(html).toContain('Disconnected accounts (1)')
    expect(html).not.toContain('disconnected@harborline.test')
    expect(html.indexOf('active@harborline.test')).toBeLessThan(
      html.indexOf('Disconnected accounts (1)'),
    )
  })

  it('lists a working account before one that needs attention', () => {
    const html = renderPageWith([account('reauth_required'), account('active')])

    expect(html.indexOf('active@harborline.test')).toBeLessThan(
      html.indexOf('reauth_required@harborline.test'),
    )
    expect(html).not.toContain('Disconnected accounts')
  })

  const propertiesOn = (account: string, count: number): ConnectionUsage[] =>
    Array.from({ length: count }, (_, index) => ({
      account,
      propertyId: `property-${account}-${index}`,
      name: `Harborline ${index}`,
      state: 'active',
    }))

  it('opens the fold and counts the properties that still use a disconnected account', () => {
    const html = renderPageWith(
      [account('disconnected'), account('active')],
      [
        ...propertiesOn('connection-disconnected', 5),
        ...propertiesOn('connection-active', 1),
      ],
    )

    expect(html).toContain('Disconnected accounts (1) · 5 properties')
    expect(html).toContain('disconnected@harborline.test')
  })

  it('keeps the fold closed when only the connected account has properties', () => {
    for (const usage of [propertiesOn('connection-active', 2), null]) {
      const html = renderPageWith([account('disconnected'), account('active')], usage)

      expect(html).toContain('Disconnected accounts (1)<')
      expect(html).not.toContain('disconnected@harborline.test')
    }
  })

  it('opens the fold when no other account is left', () => {
    const html = renderPageWith([account('disconnected')])

    expect(html).toContain('Disconnected accounts (1)')
    expect(html).toContain('disconnected@harborline.test')
  })
})
