// The shared synthetic v3 draft session: isolated PostgreSQL fixture, SQL
// ledger, real review and AI owners and a fake paid connector. Import this
// module before anything that loads the local reply catalogue: its approved
// catalogue mock registers when this module is evaluated.
import type { ReplyLanguageDetector } from '#/shared/ai-reply-language-verifier'
import { randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { vi } from 'vitest'
import { draftChannelResponse } from '#/contexts/ai/server/draft-channel.server'
import type { DraftPreviewTransport } from '#/contexts/reputation/replies/ui/composer/draft-preview-channel'
import { getPool } from '#/shared/db/pool'
import { createAiBudgetControl } from '#/shared/db/ai/ai-budget'
import {
  aiOperations,
  reviewSourceContents as contents,
  replyAiFrameReservations,
} from '#/shared/db/schema'
import { connectDraftProperty } from '#/shared/db/testing/draft-property'
import { aiReplyBrandProfile } from '#/shared/reply/ai-reply-brand-profile.server'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import type { DraftStart, DraftEvent } from '#/shared/reply/draft-session'
import {
  trialPublicKeys,
  trialService,
} from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { moneyDecision, moneyOutput } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { stageDatabaseFixture } from '#/contexts/ai/execution/reply-stage.test-fixtures'
import { createAiInProcessInference } from '#/contexts/ai/execution/ai-inprocess.adapter.server'
import { createAiExecutionAdmissionAdapter } from '#/contexts/ai/execution/ai-execution-admission.adapter.server'
import { createReplyUrgentConflictCheck } from '#/contexts/ai/analysis/reply-urgent-conflict.server'
import { createReplyWriterAuthority } from '#/contexts/ai/reply/reply-writer-authority.server'
import { createDraftingChecks } from '#/contexts/ai/reply/drafting-checks.server'
import { createDraftSessionService } from '#/contexts/ai/reply/draft-sessions.server'
import type { DraftWriterRecorder } from './measurement.server'
import { currentDraftAttempt } from '#/contexts/ai/reply/draft-attempt-check.server'
import { createReplyEditorRead } from '#/contexts/reputation/replies/reply-editor-inputs.server'
import { createDraftingInputs } from '#/contexts/reputation/replies/drafting-inputs.server'
import { createReserveWrittenReplyFrame } from '#/contexts/reputation/library/scenario-frame.server'
import { createReserveAiFrame } from '#/contexts/reputation/library/ai-frame-reservation.server'
import { inProcessAdmissionClient } from '#/composition/ai-egress-runtime'

vi.mock(import('#/shared/reply-library/local-reply-catalogue'), async (load) => {
  const real = await load()
  return {
    ...real,
    LOCAL_REPLY_CATALOGUE: JSON.parse(
      JSON.stringify(real.LOCAL_REPLY_CATALOGUE).replaceAll(
        '"provisional"',
        '"approved"',
      ),
    ),
  }
})
/** A gate a test opens later. */
export function pending() {
  let release!: () => void
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  return { pause, release }
}

/** One isolated property, review, ledger and paid-connector fake per test. */
export async function scenario(
  answers: unknown[] = [moneyDecision, moneyOutput],
  review?: {
    text?: string
    detector?: ReplyLanguageDetector
    rating?: number
    languageCode?: string
  },
  isolated?: {
    pool: ReturnType<typeof getPool>
    replica: Awaited<ReturnType<typeof stageDatabaseFixture>>['db']
  },
) {
  const f = await stageDatabaseFixture(
    'delivered-' + randomUUID(),
    24 * 3600000,
    review,
    isolated?.pool,
  )
  const {
    db,
    policy,
    property: propertyId,
    org: organizationId,
    actor: userId,
    review: reviewId,
    nowDate: clock,
    now,
  } = f
  const ctx = { organizationId, userId, role: 'AccountAdmin' } as const
  const source = await connectDraftProperty(f, f.source)
  const keys = {
    hmacKeys: 'k1:' + randomBytes(32).toString('hex'),
    sealKeys: 's1:' + randomBytes(32).toString('hex'),
    now: clock,
  }
  const credentials = createReplyWebCredentials(keys)
  const urgent = createReplyUrgentConflictCheck({
    db,
    nowEpochMillis: now,
    propertyAccessFor: () => async () => null,
  })
  const authorize = vi.fn(async (): Promise<false | { expiresAtEpochMillis: null }> => ({
    expiresAtEpochMillis: null,
  }))
  const access = { urgent, authorize, now: clock, policy }
  const authority = {
    authorize: vi.fn(async () => true),
    readBrand: async () =>
      aiReplyBrandProfile({ version: 7, displayName: 'Example Hotel' }),
    confirmationKey: randomBytes(32),
  }
  const deps = {
    db,
    idGen: randomUUID,
    clock,
    credentials,
    authority,
    writerAuthority: createReplyWriterAuthority({
      ...access,
      authorize: async () => !!(await authorize()),
    }),
    provenanceKeys: trialPublicKeys,
    drafting: createDraftingChecks(access),
  }
  const inputs = createDraftingInputs(deps)
  const sent: string[] = []
  const admission = {
    acquire: vi.fn(async () => ({
      ok: true as const,
      admissionId: randomUUID(),
      expiresAtEpochMillis: now() + 90000,
    })),
    release: vi.fn(async () => {}),
  }
  const budget = createAiBudgetControl({ idGen: randomUUID, now: clock })
  const reserved = vi.fn(async (_sequence: number) => {})
  const client = inProcessAdmissionClient(
    createAiExecutionAdmissionAdapter({
      pool: isolated?.pool ?? getPool(),
      now: clock,
      runtimePolicy: policy,
      currentReplyStage: currentDraftAttempt,
      budgetControl: {
        ...budget,
        admitAiOperation: async (tx, request) => {
          const result = await budget.admitAiOperation(tx, request)
          if (result.ok) await reserved(starts)
          return result
        },
      },
    }),
  )
  const intercept = vi.fn(async (_n: number) => {})
  const transmitted = vi.fn(async (_n: number) => {})
  let starts = 0
  const inference = createAiInProcessInference({
    caller: 'web',
    runtimePolicy: policy,
    nowEpochMillis: now,
    gateway: async () => {
      const n = ++starts
      const response = trialService({
        answer: answers[n - 1],
        detector: review?.detector,
        afterSend: () => transmitted(n),
        now,
        admission: {
          ...client,
          authorize: async (...args) => {
            await intercept(n)
            return client.authorize(...args)
          },
        },
      })
      return {
        execute: async (...args: Parameters<typeof response.gateway.execute>) => {
          const result = await response.gateway.execute(...args)
          sent.push(...response.sent)
          return result
        },
      }
    },
  })
  const events: DraftEvent[] = []
  const outcome = vi.fn()
  const measure = vi.fn<DraftWriterRecorder>(async () => randomUUID())
  const reserveFrame = createReserveWrittenReplyFrame(
    createReserveAiFrame(db),
    authority.confirmationKey,
  )
  const options = {
    db,
    credentials,
    inputs,
    access,
    now,
    id: randomUUID,
    onOutcome: outcome,
    record: measure,
    writer: {
      admission,
      inference,
      provenanceKeys: trialPublicKeys,
      reserveFrame,
      operations: f.operations,
      wait: async () => {},
      ensureReady: async () => {},
      detector: async () =>
        review?.detector ?? {
          detect: () => ({ language: 'en', probability: 1, reliable: true }),
        },
    },
  }
  const api = createDraftSessionService(options)
  const read = async (
    displayed?: Pick<DraftStart, 'expectedReply' | 'observedCycle'>,
  ): Promise<DraftStart> => {
    const [c] = await db
      .select({ version: contents.replyInputVersion })
      .from(contents)
      .where(eq(contents.reviewId, reviewId))
    const base = {
      propertyId,
      reviewId,
      replyInputVersion: c!.version!,
      expectedReply: displayed?.expectedReply ?? null,
      observedCycle: displayed?.observedCycle ?? null,
    }
    const d = await createReplyEditorRead(deps)(base, ctx)
    return {
      ...base,
      v: 3,
      kind: 'start',
      nonce: randomUUID(),
      generation: 1,
      requestKey: randomUUID(),
      preparation: 'explicit',
      trigger: 'draft',
      voiceVersion: d.voiceVersion,
      profileVersion: d.profileVersion,
      catalogueVersion: d.catalogueVersion,
      target: d.defaultTarget,
      targetTag: d.guestLanguage,
    }
  }
  const rows = () =>
    db.select().from(aiOperations).where(eq(aiOperations.propertyId, propertyId))
  const close = async () => {
    credentials.dispose()
    // Committed suites drop the whole leased database, including immutable evidence.
    if (isolated) return
    await db
      .delete(replyAiFrameReservations)
      .where(eq(replyAiFrameReservations.propertyId, propertyId))
    await source.disconnect()
  }
  const typed = await read().catch(async (error) => {
    await close()
    throw error
  })
  const receive = pending()
  const transport: DraftPreviewTransport = async (command, signal) =>
    draftChannelResponse(
      command,
      (sink) => api.dispatch(command, ctx, sink),
      () => api.disconnect(command, ctx),
      signal,
    )
  return {
    api,
    committedReplica: isolated?.replica,
    replica: () => ({ ...deps, credentials: createReplyWebCredentials(keys) }),
    transport,
    options,
    actor: ctx,
    read,
    typed,
    source,
    db,
    measure,
    access,
    events,
    sent,
    intercept,
    reserved,
    transmitted,
    admission,
    outcome,
    rows,
    close,
    f,
    sink: {
      progress: (e: DraftEvent) => {
        events.push(e)
      },
      control: (ack: Omit<Extract<DraftEvent, { status: 'control' }>, 'status'>) => {
        events.push({ status: 'control', ...ack })
      },
      terminal: (e: DraftEvent) => {
        events.push(e)
      },
      close: receive.release,
    },
    done: receive.pause,
  }
}

export type DraftScenario = Awaited<ReturnType<typeof scenario>>

/** A writer answer the final check refuses (a greeting before the reply). */
export const faultyOutput = {
  ...moneyOutput,
  replyText: 'Hello, ' + moneyOutput.replyText.replace(/^We/u, 'we'),
}
