import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { googleConnectionId, organizationId } from '#/shared/domain/ids'
import type { GoogleProviderCallAuthorization } from './contracts'
import {
  createGoogleAuthorizedProviderExecutor,
  executeGoogleProviderJson,
} from './google-client.server'
import type { GoogleProviderExecutionResult } from './google-client.port.server'

const NOW_MS = 1_800_000_000_000
const ACCESS_TOKEN = 'secret-access-token'
const authorization: GoogleProviderCallAuthorization = {
  capability: 'property.import_gbp_v2',
  organizationId: organizationId('organization-1'),
  propertyId: null,
  connectionId: googleConnectionId('11111111-1111-4111-8111-111111111111'),
  initiatorUserId: 'user-1',
  expectedCredentialGeneration: 3,
  authorizationVector: { credentialGeneration: 3 },
}
const descriptor = {
  routeKey: 'account-management.accounts.list' as const,
  accessToken: ACCESS_TOKEN,
}

function setup(answer: GoogleProviderExecutionResult) {
  const warn = vi.fn()
  const debug = vi.fn()
  const executor = createGoogleAuthorizedProviderExecutor({
    bindCredential: (token) => createHash('sha256').update(token).digest('hex'),
    admitCredentialExecution: async () => true,
    admit: async () => ({ ok: true as const, permitId: 'permit-1' }),
    gateway: { execute: vi.fn(async () => answer) },
    now: () => new Date(NOW_MS),
    logger: { warn, debug },
  })
  const request = () =>
    executeGoogleProviderJson({
      operation: 'listAccounts',
      descriptor,
      authorization,
      executor,
      nowMs: () => NOW_MS,
    })
  return { request, warn, debug }
}

const answered = (
  status: number,
  retryAfter: string | null,
): GoogleProviderExecutionResult => ({
  ok: true,
  status,
  headers: { contentType: 'application/json', cacheControl: null, retryAfter },
  body: new TextEncoder().encode('{}'),
})

const refused = (
  admissionCode: 'quota_exhausted' | 'in_flight_exhausted' | 'coordination_unavailable',
): GoogleProviderExecutionResult => ({
  ok: false,
  code: 'admission_denied',
  admissionCode,
  dispatch: 'not_sent',
  retryAfterMs: 2_000,
})

describe('Google executor logging', () => {
  it('logs its own warning when Google answers 429, and still maps it to rate_limited', async () => {
    const { request, warn } = setup(answered(429, '30'))

    await expect(request()).rejects.toMatchObject({
      kind: 'rate_limited',
      dispatch: 'answered',
      providerStatus: 429,
    })

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      {
        routeKey: 'account-management.accounts.list',
        stage: 'gateway',
        providerStatus: 429,
        retryAfterMs: 30_000,
      },
      'Google answered 429',
    )
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ACCESS_TOKEN)
  })

  it('logs a 429 with no Retry-After header as null', async () => {
    const { request, warn } = setup(answered(429, null))

    await expect(request()).rejects.toMatchObject({ kind: 'rate_limited' })
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ providerStatus: 429, retryAfterMs: null }),
      'Google answered 429',
    )
  })

  it('says nothing for other answers', async () => {
    const { request, warn } = setup(answered(200, null))

    await expect(request()).resolves.toEqual({})
    expect(warn).not.toHaveBeenCalled()
  })

  it.each(['quota_exhausted', 'in_flight_exhausted'] as const)(
    'logs our own %s refusal at debug and not as a Google answer',
    async (code) => {
      const { request, warn, debug } = setup(refused(code))

      await expect(request()).rejects.toMatchObject({
        kind: 'rate_limited',
        dispatch: 'not_sent',
      })
      expect(warn).not.toHaveBeenCalled()
      expect(debug).toHaveBeenCalledWith(
        expect.objectContaining({ admissionCode: code, dispatch: 'not_sent' }),
        'Google provider execution rejected',
      )
    },
  )

  it('keeps every other gateway refusal at warn', async () => {
    const { request, warn, debug } = setup(refused('coordination_unavailable'))

    await expect(request()).rejects.toMatchObject({ kind: 'upstream_error' })
    expect(debug).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ admissionCode: 'coordination_unavailable' }),
      'Google provider execution rejected',
    )
  })
})
