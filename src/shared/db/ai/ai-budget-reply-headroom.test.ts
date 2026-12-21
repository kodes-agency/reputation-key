import { beforeEach, describe, expect, it, vi } from 'vitest'
import { drizzle } from 'drizzle-orm/pg-proxy'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import { REPLY_CLASSIFIER, REPLY_WRITER } from '#/shared/reply/reply-scenario-profile'
import { REPLY_DRAFTING_V2_OPERATION_PROFILE } from '#/shared/reply/profile'
import { replyDynamicDeveloperBytes } from '#/shared/reply/request'
import { OPENAI_PROVIDER_ATTESTATION_V1 } from '#/shared/ai-provider-profile/ai-openai-provider-attestation'
import { OPENAI_PRICE_CATALOGUE_V2 } from '#/shared/ai-provider-profile/ai-openai-provider-profile'
import { maximumCostMicrosWith } from '#/shared/ai-provider-profile/ai-provider-pricing'
import {
  createAiBudgetControl,
  type AiBudgetAdmissionInput,
  type AiBudgetTx,
} from './ai-budget'

// The proxy renders the real PostgreSQL statements and decodes driver rows without
// a connection; the money arithmetic on a real window is in
// ai-budget-reply.integration.test.ts.

const OPERATION_ID = '7a000000-0000-4000-8000-000000000001'
const WINDOW_ID = '7a000000-0000-4000-8000-0000000000aa'
const PAYLOAD_BYTES = 3_000

// Independent expectations: the approved v3 figures, priced with the sealed
// OpenAI catalogue, not with anything ai-budget.ts computes.
const stageMaximum = (pairingBytes: number, outputTokens: number, payloadBytes: number) =>
  maximumCostMicrosWith(
    OPENAI_PRICE_CATALOGUE_V2,
    { staticTokenBearingBytes: pairingBytes, maxOutputTokens: outputTokens },
    payloadBytes,
  )
const CLASSIFIER_MAX = stageMaximum(
  REPLY_CLASSIFIER.pairing.staticTokenBearing.bytes,
  REPLY_DRAFTING_V3.classifier.outputTokens,
  PAYLOAD_BYTES,
)
const WRITER_FIRST_MAX = stageMaximum(
  REPLY_WRITER.pairing.staticTokenBearing.bytes + REPLY_DRAFTING_V3.dynamicDeveloperBytes,
  REPLY_DRAFTING_V3.writer.outputTokens,
  REPLY_DRAFTING_V3.payloadBytes,
)
const WRITER_MAX = stageMaximum(
  REPLY_WRITER.pairing.staticTokenBearing.bytes + REPLY_DRAFTING_V3.dynamicDeveloperBytes,
  REPLY_DRAFTING_V3.writer.outputTokens,
  PAYLOAD_BYTES,
)
const V2_MAX = maximumCostMicrosWith(
  OPENAI_PRICE_CATALOGUE_V2,
  {
    staticTokenBearingBytes:
      REPLY_DRAFTING_V2_OPERATION_PROFILE.staticTokenBearingBytes +
      replyDynamicDeveloperBytes(REPLY_DRAFTING_V2_OPERATION_PROFILE.profileVersion),
    maxOutputTokens: REPLY_DRAFTING_V2_OPERATION_PROFILE.maxOutputTokens,
  },
  PAYLOAD_BYTES,
)

type OperationColumns = Record<string, unknown>

const v3Row = (operationProfileVersion: string): OperationColumns => ({
  id: OPERATION_ID,
  command: 'reply',
  capability: 'reply_drafting',
  reserved_micros: 0,
  cost_window_id: null,
  operation_profile_version: operationProfileVersion,
  capability_runtime_profile_version: REPLY_DRAFTING_V3.runtime,
  provider_deployment_profile_version: REPLY_DRAFTING_V3.deployment,
  provider_id: 'openai',
  provider_model: OPENAI_PROVIDER_ATTESTATION_V1.model,
  provider_request_profile_version: OPENAI_PROVIDER_ATTESTATION_V1.requestProfileVersion,
  provider_request_profile_digest: OPENAI_PROVIDER_ATTESTATION_V1.digest,
})

const v2Row = (): OperationColumns => ({
  ...v3Row(REPLY_DRAFTING_V2_OPERATION_PROFILE.profileVersion),
  capability_runtime_profile_version:
    REPLY_DRAFTING_V2_OPERATION_PROFILE.capabilityRuntimeProfileVersion,
  provider_id: null,
  provider_model: null,
  provider_request_profile_version: null,
  provider_request_profile_digest: null,
})

const state = {
  operation: v3Row(REPLY_CLASSIFIER.profile.profileVersion),
  windowFits: true,
}

/** The quoted column names a single-table select lists, in order. */
function selectedColumns(sql: string): string[] {
  const list = sql.slice('select '.length, sql.indexOf(' from '))
  return list.split(', ').map((item) => {
    const names = [...item.matchAll(/"([a-z_]+)"/g)].map((match) => match[1] ?? '')
    return names.at(-1) ?? ''
  })
}

const execute = vi.fn(async (sql: string, _params: unknown[]) => {
  if (sql.startsWith('select') && sql.includes('from "ai_operations"')) {
    return { rows: [selectedColumns(sql).map((column) => state.operation[column])] }
  }
  if (sql.startsWith('select') && sql.includes('from "ai_execution_control_heads"')) {
    return {
      rows: [
        'global',
        `provider:${REPLY_DRAFTING_V3.deployment}`,
        'capability:reply_drafting',
      ].map((scopeKey) => [scopeKey, 'enabled', 'accepting']),
    }
  }
  if (sql.startsWith('update "ai_organization_cost_windows"')) {
    return { rows: state.windowFits ? [[WINDOW_ID]] : [] }
  }
  return { rows: [] as unknown[][] }
})
const tx = drizzle(execute) as unknown as AiBudgetTx
const budget = createAiBudgetControl({
  idGen: () => WINDOW_ID,
  now: () => new Date('2026-12-16T10:00:00Z'),
})

const admission = (operationProfileVersion?: string): AiBudgetAdmissionInput => ({
  organizationId: 'org-reply-budget',
  propertyId: '7a000000-0000-4000-8000-0000000000ff',
  operationKey: OPERATION_ID,
  routeKey: 'reply-suggestion',
  ...(operationProfileVersion === undefined ? {} : { operationProfileVersion }),
  providerPayloadBytes: PAYLOAD_BYTES,
})

function statement(prefix: string) {
  const call = execute.mock.calls.find(([sql]) => sql.startsWith(prefix))
  if (!call) throw new Error(`no statement starting ${prefix}`)
  return { sql: call[0], params: call[1] }
}

const windowCheck = () => statement('update "ai_organization_cost_windows"')
const operationCharge = () => statement('update "ai_operations"')
const touchedWindow = () =>
  execute.mock.calls.some(([sql]) => sql.includes('"ai_organization_cost_windows"'))

beforeEach(() => {
  execute.mockClear()
  state.operation = v3Row(REPLY_CLASSIFIER.profile.profileVersion)
  state.windowFits = true
})

describe('reply-scenario-v1 combined money headroom', () => {
  it('checks the classifier plus the full first writer maximum in the one conditional update', async () => {
    await expect(
      budget.admitAiOperation(tx, admission(REPLY_CLASSIFIER.profile.profileVersion)),
    ).resolves.toEqual({
      ok: true,
      operationId: OPERATION_ID,
      reservedMicros: CLASSIFIER_MAX,
    })

    const { sql, params } = windowCheck()
    expect(sql).toContain(
      '"reserved_micros" + "ai_organization_cost_windows"."settled_micros" + $',
    )
    expect(sql).toMatch(/\+ \$\d+ <= "ai_organization_cost_windows"\."cap_micros"/)
    // The window takes the classifier alone; the condition needs the writer too.
    expect(params).toContain(CLASSIFIER_MAX)
    expect(params).toContain(CLASSIFIER_MAX + WRITER_FIRST_MAX)
    expect(params).not.toContain(WRITER_FIRST_MAX)
  })

  it('never precharges the writer on the operation', async () => {
    await budget.admitAiOperation(tx, admission(REPLY_CLASSIFIER.profile.profileVersion))

    const { sql, params } = operationCharge()
    expect(sql).toContain('"reserved_micros" = $')
    expect(params).toContain(CLASSIFIER_MAX)
    expect(params).not.toContain(CLASSIFIER_MAX + WRITER_FIRST_MAX)
  })

  it('refuses before charging when the pair cannot fit, even if the classifier alone could', async () => {
    state.windowFits = false

    await expect(
      budget.admitAiOperation(tx, admission(REPLY_CLASSIFIER.profile.profileVersion)),
    ).resolves.toEqual({ ok: false, code: 'budget_exhausted' })
    expect(
      execute.mock.calls.some(([sql]) => sql.startsWith('update "ai_operations"')),
    ).toBe(false)
  })

  it('prices the writer at the full approved payload, not the classifier request size', () => {
    expect(WRITER_FIRST_MAX).toBeGreaterThan(WRITER_MAX)
    expect(REPLY_WRITER.profile.providerPayloadByteLimit).toBe(
      REPLY_DRAFTING_V3.payloadBytes,
    )
    expect(replyDynamicDeveloperBytes(REPLY_WRITER.profile.profileVersion)).toBe(
      REPLY_DRAFTING_V3.dynamicDeveloperBytes,
    )
  })
})

describe('reply-suggestion-v3 writer and repair admission', () => {
  it('reserves only its own stage maximum, with its dynamic instructions, and needs no headroom', async () => {
    state.operation = v3Row(REPLY_WRITER.profile.profileVersion)

    await expect(
      budget.admitAiOperation(tx, admission(REPLY_WRITER.profile.profileVersion)),
    ).resolves.toEqual({
      ok: true,
      operationId: OPERATION_ID,
      reservedMicros: WRITER_MAX,
    })
    expect(windowCheck().params).toContain(WRITER_MAX)
    expect(windowCheck().params.filter((value) => value === WRITER_MAX)).toHaveLength(2)
  })
})

describe('new reply operations fail closed', () => {
  const cases: ReadonlyArray<
    readonly [string, string | undefined, (row: OperationColumns) => OperationColumns]
  > = [
    ['an absent requested version on a classifier row', undefined, (row) => row],
    [
      'a requested version the row does not record',
      REPLY_WRITER.profile.profileVersion,
      (row) => row,
    ],
    [
      'a row that records no profile version',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({ ...row, operation_profile_version: null }),
    ],
    [
      'an absent provider',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({ ...row, provider_id: null }),
    ],
    [
      'a provider with no reply pairing',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({ ...row, provider_id: 'anthropic' }),
    ],
    [
      'an unknown provider',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({ ...row, provider_id: 'mistral' }),
    ],
    [
      'another model',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({ ...row, provider_model: 'gpt-other' }),
    ],
    [
      'the streaming request profile',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({
        ...row,
        provider_request_profile_version: 'openai-responses-stream-v1',
      }),
    ],
    [
      'another attestation digest',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({ ...row, provider_request_profile_digest: '0'.repeat(64) }),
    ],
    [
      'another deployment',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({
        ...row,
        provider_deployment_profile_version: 'private-beta-global-v3',
      }),
    ],
    [
      'another runtime',
      REPLY_CLASSIFIER.profile.profileVersion,
      (row) => ({
        ...row,
        capability_runtime_profile_version: 'reply-drafting-runtime-v2',
      }),
    ],
  ]

  it.each(cases)(
    'refuses %s before any window is touched',
    async (_name, requested, change) => {
      state.operation = change(v3Row(REPLY_CLASSIFIER.profile.profileVersion))

      await expect(budget.admitAiOperation(tx, admission(requested))).resolves.toEqual({
        ok: false,
        code: 'capability_unavailable',
      })
      expect(touchedWindow()).toBe(false)
    },
  )

  it('refuses a writer row priced through the legacy route default', async () => {
    state.operation = v3Row(REPLY_WRITER.profile.profileVersion)

    await expect(budget.admitAiOperation(tx, admission())).resolves.toEqual({
      ok: false,
      code: 'capability_unavailable',
    })
    expect(touchedWindow()).toBe(false)
  })
})

describe('legacy reply-suggestion-v2 admission', () => {
  it('keeps its own reservation and condition, with no writer headroom', async () => {
    state.operation = v2Row()

    await expect(budget.admitAiOperation(tx, admission())).resolves.toEqual({
      ok: true,
      operationId: OPERATION_ID,
      reservedMicros: V2_MAX,
    })
    expect(windowCheck().params.filter((value) => value === V2_MAX)).toHaveLength(2)
  })

  it('still prices a v2 row that records no profile version', async () => {
    state.operation = { ...v2Row(), operation_profile_version: null }

    await expect(budget.admitAiOperation(tx, admission())).resolves.toMatchObject({
      ok: true,
      reservedMicros: V2_MAX,
    })
  })
})
