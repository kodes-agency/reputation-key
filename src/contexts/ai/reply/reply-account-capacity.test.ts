import { describe, expect, it, vi } from 'vitest'
import type { AiAdmissionPort } from '../execution/ai-lane-admission.port.server'
import { admitReplyDraft } from './requests.server'
import {
  admitInteractiveDraft,
  releaseReplyAdmissionOnce,
  replyDraftingAction,
  replyDraftingV2AdmissionStage,
  replyDraftingV2DispatchFits,
  rewriteReplyDraftingV2,
  type ReplyDraftingV2Attempt,
} from './workflow.server'
import type { GenerateReplySuggestionInput } from './reply-suggestion-contract.server'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'

// Legacy v2 drafting on the provider account's token capacity: its exact
// registered profile, a latest dispatch that covers every send its admission
// allows, one opaque action shared by the parent and its single rewrite, and a
// full hold unless the provider was provably never called.

const NOW = 1_786_000_000_000
const ACTION_KEY = /^[0-9a-f]{64}$/
const input = {
  organizationId: organizationId('tenant'),
  propertyId: propertyId('11111111-1111-4111-8111-111111111111'),
  reviewId: reviewId('review'),
  actorUserId: userId('manager'),
} as const satisfies Partial<GenerateReplySuggestionInput>
const root: ReplyDraftingV2Attempt = {
  parentOperationId: null,
  rewriteOrdinal: 0,
  rewriteIssues: [],
}

function admissionPort(
  answers: ReadonlyArray<Awaited<ReturnType<AiAdmissionPort['acquire']>>>,
) {
  let call = 0
  return {
    acquire: vi.fn<AiAdmissionPort['acquire']>(
      async () => answers[Math.min(call++, answers.length - 1)]!,
    ),
    release: vi.fn<AiAdmissionPort['release']>(async () => undefined),
  }
}
const admitted = {
  ok: true,
  admissionId: 'admission-1',
  expiresAtEpochMillis: 0,
} as const

describe('reply drafting v2 admission stage', () => {
  it('names the registered v2 profile and holds the whole admission lease', () => {
    expect(replyDraftingV2AdmissionStage(NOW)).toEqual({
      operationProfileVersion: 'reply-suggestion-v2',
      providerDeploymentProfileVersion: 'private-beta-global-v3',
      latestDispatchEpochMillis: NOW + 90_000,
    })
  })

  it('fits a provider request that ends exactly at the latest dispatch, not one later', () => {
    const granted = replyDraftingV2AdmissionStage(NOW).latestDispatchEpochMillis
    expect(replyDraftingV2DispatchFits(granted, NOW + 90_000)).toBe(true)
    expect(replyDraftingV2DispatchFits(granted, NOW + 90_001)).toBe(false)
    expect(replyDraftingV2DispatchFits(undefined, NOW + 90_001)).toBe(true)
  })
})

describe('reply drafting action identity', () => {
  it('gives each new request its own opaque action, not yet admitted', () => {
    const first = replyDraftingAction(root)
    const second = replyDraftingAction(root)
    expect(first.actionKey).toMatch(ACTION_KEY)
    expect(second.actionKey).toMatch(ACTION_KEY)
    expect(first.actionKey).not.toBe(second.actionKey)
    expect(first.actionAlreadyAdmitted).toBe(false)
  })

  it('keeps the parent action for its rewrite, already admitted', () => {
    const key = 'a'.repeat(64)
    expect(
      replyDraftingAction({
        parentOperationId: 'parent',
        rewriteOrdinal: 1,
        rewriteIssues: [],
        actionKey: key,
      }),
    ).toEqual({ actionKey: key, actionAlreadyAdmitted: true })
  })

  it('treats a rewrite without its parent action as a new action', () => {
    const action = replyDraftingAction({
      parentOperationId: 'parent',
      rewriteOrdinal: 1,
      rewriteIssues: [],
    })
    expect(action.actionKey).toMatch(ACTION_KEY)
    expect(action.actionAlreadyAdmitted).toBe(false)
  })
})

describe('reply drafting admission request', () => {
  it('admits an explicit draft interactively with its stage and action', async () => {
    const admission = admissionPort([admitted])
    const action = { actionKey: 'b'.repeat(64), actionAlreadyAdmitted: false }

    await admitReplyDraft(
      { admission, nowEpochMillis: () => NOW },
      { ...input, intent: 'explicit' },
      NOW,
      action,
    )

    expect(admission.acquire).toHaveBeenCalledExactlyOnceWith({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      lane: 'interactive',
      nowEpochMillis: NOW,
      operationProfileVersion: 'reply-suggestion-v2',
      providerDeploymentProfileVersion: 'private-beta-global-v3',
      latestDispatchEpochMillis: NOW + 90_000,
      actionKey: action.actionKey,
      actionAlreadyAdmitted: false,
    })
  })

  it('admits a background draft with its stage and actor cap, without an action', async () => {
    const admission = admissionPort([admitted])

    await admitReplyDraft(
      { admission, nowEpochMillis: () => NOW },
      { ...input, intent: 'background' },
      NOW,
      { actionKey: 'c'.repeat(64), actionAlreadyAdmitted: false },
    )

    expect(admission.acquire).toHaveBeenCalledExactlyOnceWith({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      lane: 'background',
      backgroundDraftActorUserId: input.actorUserId,
      nowEpochMillis: NOW,
      operationProfileVersion: 'reply-suggestion-v2',
      providerDeploymentProfileVersion: 'private-beta-global-v3',
      latestDispatchEpochMillis: NOW + 90_000,
    })
  })

  it('asks again after a short busy wait with a dispatch bound from the later clock', async () => {
    const admission = admissionPort([
      {
        ok: false,
        code: 'admission_busy',
        retryAfterEpochMillis: NOW + 1_000,
        scope: 'property',
      },
      admitted,
    ])
    const action = { actionKey: 'd'.repeat(64), actionAlreadyAdmitted: true }

    await expect(
      admitInteractiveDraft(
        { admission, nowEpochMillis: () => NOW + 1_200, sleep: async () => undefined },
        input,
        NOW,
        action,
      ),
    ).resolves.toEqual(admitted)

    const requests = admission.acquire.mock.calls.map(([request]) => request)
    expect(requests.map((request) => request.latestDispatchEpochMillis)).toEqual([
      NOW + 90_000,
      NOW + 1_200 + 90_000,
    ])
    expect(requests.every((request) => request.actionKey === action.actionKey)).toBe(true)
    expect(requests.every((request) => request.actionAlreadyAdmitted === true)).toBe(true)
  })
})

describe('reply admission release', () => {
  it('keeps the full account bound by default and releases only once', async () => {
    const admission = admissionPort([admitted])
    const release = releaseReplyAdmissionOnce(admission, 'admission-1')

    await release()
    await release('not_sent')

    expect(admission.release).toHaveBeenCalledExactlyOnceWith({
      admissionId: 'admission-1',
    })
  })

  it('frees the account weight on proof that nothing was sent', async () => {
    const admission = admissionPort([admitted])

    await releaseReplyAdmissionOnce(admission, 'admission-1')('not_sent')

    expect(admission.release).toHaveBeenCalledExactlyOnceWith({
      admissionId: 'admission-1',
      dispatch: 'not_sent',
    })
  })
})

describe('reply rewrite action', () => {
  it('releases the parent with its full bound and rewrites under the same action', async () => {
    const order: string[] = []
    const release = vi.fn(async () => {
      order.push('release')
    })
    const execute = vi.fn(async (attempt: ReplyDraftingV2Attempt) => {
      order.push('execute')
      return attempt
    })
    const key = 'e'.repeat(64)

    const child = await rewriteReplyDraftingV2({
      attempt: { ...root, actionKey: key, logicalDeadlineEpochMillis: NOW + 150_000 },
      operationId: 'parent-operation',
      issues: ['digits'],
      nowEpochMillis: NOW,
      recheck: async () => true,
      release,
      execute,
      refused: null,
      isBusy: () => false,
    })

    expect(order).toEqual(['release', 'execute'])
    expect(release).toHaveBeenCalledExactlyOnceWith()
    expect(child).toEqual(
      expect.objectContaining({
        parentOperationId: 'parent-operation',
        rewriteOrdinal: 1,
        actionKey: key,
      }),
    )
  })
})
