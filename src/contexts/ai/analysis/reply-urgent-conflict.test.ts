// Whether a current Urgent finding stops an AI reply suggestion (design "Which guest
// facts can stop a suggestion", Phase D). Synthetic facts only: no guest words, and the
// reader is exercised without a database to prove what it refuses before reading.
import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  organizationId,
  propertyId,
  reviewId,
  userId,
  type PropertyId,
} from '#/shared/domain/ids'
import type { Permission } from '#/shared/domain/permissions'
import type { Database } from '#/shared/db'
import {
  MERCHANT_AI_NOTICE_DIGEST,
  MERCHANT_AI_NOTICE_VERSION,
} from '#/shared/merchant-ai-notice-contract'
import type {
  ReplyScenarioDecision,
  WrittenScenario,
} from '#/shared/reply/reply-scenario'
import {
  decideReplyUrgentConflict,
  supportsSeriousResponse,
  type UrgentConflictBinding,
  type UrgentConflictFacts,
  type VerifiedReplyScenario,
} from './reply-urgent-conflict-rule.server'
import {
  createReplyUrgentConflictCheck,
  type ReplyUrgentConflictInput,
} from './reply-urgent-conflict.server'

const ORG = 'urgent-conflict-org'
const PROPERTY = '7c000000-0000-4000-8000-000000000001'
const REVIEW = '7c000000-0000-4000-8000-000000000002'
const CONNECTION = '7c000000-0000-4000-8000-000000000003'
const INPUT_VERSION = '7c000000-0000-4000-8000-000000000004'
const LINEAGE = '7c000000-0000-4000-8000-000000000005'
const OPERATION_LINEAGE = LINEAGE
const NOW = new Date('2026-12-16T12:00:00.000Z')
const LATER = new Date('2030-01-01T00:00:00.000Z')
const DIGEST = 'a'.repeat(64)

function decisionFor(scenario: WrittenScenario): ReplyScenarioDecision {
  const base: ReplyScenarioDecision = {
    case: scenario,
    primary: [1],
    primaryTopic: null,
    secondary: [],
    pointCoverage: 'complete',
    seriousRefs: [],
    disputeRefs: [],
    problemRefs: [],
    praiseRefs: [],
    uncertainty: 'clear',
    avoidSpans: [],
  }
  switch (scenario) {
    case 'serious':
      return { ...base, seriousRefs: [1] }
    case 'money':
      return { ...base, disputeRefs: [1] }
    case 'complaint':
      return { ...base, problemRefs: [1] }
    case 'mixed':
    case 'praise_with_issue':
      return { ...base, problemRefs: [1], praiseRefs: [2] }
    case 'praise':
      return { ...base, praiseRefs: [1] }
    case 'unclear':
      return { ...base, uncertainty: 'ordinary_ambiguity' }
  }
}

function verified(scenario: WrittenScenario): VerifiedReplyScenario {
  return {
    status: 'verified',
    case: scenario,
    topic: null,
    decision: decisionFor(scenario),
  }
}

const BINDING: UrgentConflictBinding = {
  organizationId: ORG,
  propertyId: PROPERTY,
  reviewId: REVIEW,
  googleConnectionId: CONNECTION,
  replyInputVersion: INPUT_VERSION,
  verification: verified('complaint'),
}

type Analysis = NonNullable<UrgentConflictFacts['analysis']>

function facts(
  change: Partial<{
    source: Partial<NonNullable<UrgentConflictFacts['source']>> | null
    authorization: Partial<NonNullable<UrgentConflictFacts['authorization']>> | null
    profile: Partial<NonNullable<UrgentConflictFacts['profile']>> | null
    analysis: Partial<Omit<Analysis, 'operation'>> | null
    operation: Partial<Analysis['operation']>
  }> = {},
): UrgentConflictFacts {
  const operation: Analysis['operation'] = {
    state: 'succeeded',
    command: 'analysis',
    capability: 'review_analysis',
    organizationId: ORG,
    propertyId: PROPERTY,
    reviewId: REVIEW,
    sourceEpoch: 0,
    sourceRevision: 3,
    analysisSequence: 7,
    authorizationLineageId: OPERATION_LINEAGE,
    noticeVersion: MERCHANT_AI_NOTICE_VERSION,
    noticeDigest: MERCHANT_AI_NOTICE_DIGEST,
    sourcePolicyId: 'google-business-profile-source-policy-v1',
    redactionProfileVersion: 'gbp-review-global-v1',
    capabilityFences: { capability: 'review_analysis', reviewAnalysisEpoch: 2 },
    sourceDigest: DIGEST,
    sourceByteCount: 120,
    ...change.operation,
  }
  return {
    source:
      change.source === null
        ? null
        : {
            googleConnectionId: CONNECTION,
            replyInputVersion: INPUT_VERSION,
            sourceEpoch: 0,
            sourceRevision: 3,
            contentSourceEpoch: 0,
            contentSourceRevision: 3,
            analysisSequence: 7,
            sourceDigest: DIGEST,
            sourceByteCount: 120,
            contentExpiresAt: LATER,
            replyStateRevision: 1,
            ...change.source,
          },
    authorization:
      change.authorization === null
        ? null
        : {
            state: 'enabled',
            authorizationLineageId: LINEAGE,
            capabilities: ['review_analysis', 'reply_drafting'],
            reviewAnalysisEpoch: 2,
            authorizedSourceEpoch: 0,
            analysisStartSequence: 1,
            noticeVersion: MERCHANT_AI_NOTICE_VERSION,
            noticeDigest: MERCHANT_AI_NOTICE_DIGEST,
            sourcePolicyId: 'google-business-profile-source-policy-v1',
            redactionProfileFamily: 'gbp-review-global-v1',
            ...change.authorization,
          },
    profile:
      change.profile === null
        ? null
        : { lifecycleState: 'active', sourceEpoch: 0, ...change.profile },
    analysis:
      change.analysis === null
        ? null
        : {
            sourceEpoch: 0,
            sourceRevision: 3,
            analysisSequence: 7,
            status: 'ready',
            urgentReason: 'health',
            authorizationLineageId: LINEAGE,
            reviewAnalysisEpoch: 2,
            matchesProfile: true,
            expiresAt: LATER,
            ...change.analysis,
            operation,
          },
  }
}

const decide = (
  change: Parameters<typeof facts>[0] = {},
  binding: Partial<UrgentConflictBinding> = {},
) => decideReplyUrgentConflict({ ...BINDING, ...binding }, facts(change), NOW)

describe('a current, authorised Urgent finding', () => {
  it.each([
    'money',
    'complaint',
    'mixed',
    'praise_with_issue',
    'praise',
    'unclear',
  ] as const)('withholds a %s suggestion for the exact current revision', (scenario) => {
    expect(decide({}, { verification: verified(scenario) })).toEqual({
      status: 'conflict',
    })
  })

  it.each(['safety', 'health', 'discrimination', 'legal_threat'] as const)(
    'lets an independently supported serious response go ahead for %s',
    (urgentReason) => {
      expect(
        decide({ analysis: { urgentReason } }, { verification: verified('serious') }),
      ).toEqual({ status: 'clear' })
    },
  )

  it('counts an operation still awaiting delivery as succeeded', () => {
    expect(
      decide(
        { operation: { state: 'succeeded_pending_delivery' } },
        { verification: verified('complaint') },
      ),
    ).toEqual({ status: 'conflict' })
  })
})

describe('a serious case the classifier did not support itself', () => {
  it.each([
    ['no serious flag', { seriousRefs: [] }],
    ['primary evidence outside its serious flags', { seriousRefs: [2] }],
    ['an ambiguous answer', { uncertainty: 'sensitive_ambiguity' as const }],
  ])('is no compatible response: %s', (_label, change) => {
    const claimed: VerifiedReplyScenario = {
      ...verified('serious'),
      decision: { ...decisionFor('serious'), ...change },
    }
    expect(supportsSeriousResponse(claimed)).toBe(false)
    expect(decide({}, { verification: claimed })).toEqual({ status: 'conflict' })
  })

  it('cannot be manufactured from the Urgent flag for a complaint', () => {
    const relabelled: VerifiedReplyScenario = {
      ...verified('serious'),
      decision: decisionFor('complaint'),
    }
    expect(decide({}, { verification: relabelled })).toEqual({ status: 'conflict' })
  })
})

describe('no guest evidence enters the decision', () => {
  it.each([
    ['Review Analysis was never enabled', { authorization: null }],
    ['Review Analysis is disabled', { authorization: { state: 'disabled' } }],
    ['Review Analysis was revoked', { authorization: { state: 'revoked' } }],
    [
      'the grant no longer carries Review Analysis',
      { authorization: { capabilities: ['reply_drafting'] } },
    ],
    ['no result yet', { analysis: null }],
    ['the analysis could not read the review', { analysis: { status: 'unavailable' } }],
    ['the analysis found nothing urgent', { analysis: { urgentReason: null } }],
    ['the result belongs to an older revision', { analysis: { sourceRevision: 2 } }],
    [
      'the result belongs to an earlier analysis of the revision',
      { analysis: { analysisSequence: 6 } },
    ],
    [
      'the result came from an earlier grant',
      { analysis: { authorizationLineageId: '7c000000-0000-4000-8000-0000000000ff' } },
    ],
    [
      'the result came from an earlier Review Analysis epoch',
      { analysis: { reviewAnalysisEpoch: 1 } },
    ],
    [
      'the result precedes the grant’s first analysed review',
      { authorization: { analysisStartSequence: 8 } },
    ],
    [
      'the grant covers another source epoch',
      { authorization: { authorizedSourceEpoch: 1 } },
    ],
    ['the result has expired', { analysis: { expiresAt: NOW } }],
    [
      'the result was produced under no recorded notice',
      { operation: { noticeVersion: null } },
    ],
  ] as const)('when %s', (_label, change) => {
    expect(decide(change as Parameters<typeof facts>[0])).toEqual({ status: 'clear' })
  })
})

describe('a stale restatement of the same revision', () => {
  it('is older evidence when the words changed under the same revision', () => {
    expect(decide({ source: { sourceDigest: 'b'.repeat(64) } })).toEqual({
      status: 'clear',
    })
  })

  it('is older evidence when only the canonical size changed', () => {
    expect(decide({ source: { sourceByteCount: 121 } })).toEqual({ status: 'clear' })
  })

  it('cannot be proved without the operation’s own digest, so it withholds', () => {
    expect(decide({ operation: { sourceDigest: null } })).toEqual({
      status: 'indeterminate',
      reason: 'analysis',
    })
    expect(decide({ operation: { sourceByteCount: null } })).toEqual({
      status: 'indeterminate',
      reason: 'analysis',
    })
  })
})

describe('the source the suggestion was bound to', () => {
  it.each([
    ['is gone', { source: null }],
    [
      'moved to another Google connection',
      { source: { googleConnectionId: '7c000000-0000-4000-8000-0000000000aa' } },
    ],
    ['lost its connection', { source: { googleConnectionId: null } }],
    ['has no reply input version yet', { source: { replyInputVersion: null } }],
    [
      'rotated its reply input version',
      { source: { replyInputVersion: '7c000000-0000-4000-8000-0000000000bb' } },
    ],
    ['has expired content', { source: { contentExpiresAt: NOW } }],
    [
      'has content of another revision than the review',
      { source: { contentSourceRevision: 2 } },
    ],
    [
      'has content of another epoch than the review',
      { source: { contentSourceEpoch: 1 } },
    ],
  ] as const)('withholds when the source %s', (_label, change) => {
    expect(decide(change as Parameters<typeof facts>[0])).toEqual({
      status: 'indeterminate',
      reason: 'source',
    })
  })

  it('withholds a stale binding even when no analysis exists', () => {
    expect(decide({ analysis: null, source: { replyInputVersion: null } })).toEqual({
      status: 'indeterminate',
      reason: 'source',
    })
  })
})

describe('an Urgent finding whose authority cannot be established', () => {
  it.each([
    ['the processing profile is missing', { profile: null }],
    [
      'the processing profile is rebuilding',
      { profile: { lifecycleState: 'migrating' } },
    ],
    ['the processing profile is on another epoch', { profile: { sourceEpoch: 1 } }],
    ['the result follows no current profile', { analysis: { matchesProfile: false } }],
    ['its operation has not succeeded', { operation: { state: 'executing' } }],
    ['its operation is not an analysis', { operation: { command: 'reply' } }],
    ['its operation served another review', { operation: { reviewId: PROPERTY } }],
    ['its operation served another Property', { operation: { propertyId: REVIEW } }],
    ['its operation was another revision', { operation: { sourceRevision: 2 } }],
    ['its operation was another sequence', { operation: { analysisSequence: 6 } }],
    [
      'its operation was another lineage',
      { operation: { authorizationLineageId: '7c000000-0000-4000-8000-0000000000cc' } },
    ],
    [
      'its operation was fenced to another epoch',
      {
        operation: {
          capabilityFences: { capability: 'review_analysis', reviewAnalysisEpoch: 1 },
        },
      },
    ],
    ['its operation carries no fence', { operation: { capabilityFences: null } }],
    [
      'its operation used another source policy',
      { operation: { sourcePolicyId: 'other' } },
    ],
    [
      'its operation used another redaction profile',
      { operation: { redactionProfileVersion: 'other' } },
    ],
    ['its reason is not one RepKey knows', { analysis: { urgentReason: 'weather' } }],
  ] as const)('withholds when %s', (_label, change) => {
    expect(decide(change as Parameters<typeof facts>[0])).toEqual({
      status: 'indeterminate',
      reason: 'analysis',
    })
  })

  it('never turns an unestablished finding into a conflict that names it', () => {
    const answer = decide({ profile: null })
    expect(Object.keys(answer).sort()).toEqual(['reason', 'status'])
  })
})

describe('what an answer carries', () => {
  it('holds no reason, sequence or guest detail', () => {
    expect(Object.keys(decide())).toEqual(['status'])
    expect(Object.keys(decide({}, { verification: verified('serious') }))).toEqual([
      'status',
    ])
  })
})

// ─── The reader's refusals before any read ──────────────────────────────────

const ACTOR = {
  userId: userId('urgent-conflict-manager'),
  organizationId: organizationId(ORG),
  role: 'PropertyManager',
  effectivePermissions: new Set<Permission>([
    'inbox.read',
    'ai.reply.generate',
    'reply.manage',
  ]),
  scopeByPermission: new Map<Permission, 'assigned'>([
    ['inbox.read', 'assigned'],
    ['ai.reply.generate', 'assigned'],
    ['reply.manage', 'assigned'],
  ]),
} as unknown as AuthContext

function untouchableDatabase(): Database {
  return new Proxy({} as Database, {
    get() {
      throw new Error('the check read the database before deciding access')
    },
  })
}

function input(change: Partial<ReplyUrgentConflictInput> = {}): ReplyUrgentConflictInput {
  return {
    organizationId: organizationId(ORG),
    propertyId: propertyId(PROPERTY),
    reviewId: reviewId(REVIEW),
    googleConnectionId: CONNECTION,
    actorUserId: ACTOR.userId,
    actor: ACTOR,
    replyInputVersion: INPUT_VERSION,
    boundary: 'writer_start',
    verification: verified('complaint'),
    ...change,
  }
}

function check(assigned: readonly string[] | (() => Promise<never>)) {
  const lookup = vi.fn(
    typeof assigned === 'function'
      ? assigned
      : async () => assigned.map((id) => propertyId(id)) as readonly PropertyId[],
  )
  const subject = createReplyUrgentConflictCheck({
    db: untouchableDatabase(),
    propertyAccessFor: () => lookup,
    nowEpochMillis: () => NOW.getTime(),
  })
  return { subject, lookup }
}

describe('the reader refuses before reading any guest finding', () => {
  it('when the actor cannot reach the Property', async () => {
    const { subject } = check(['7c000000-0000-4000-8000-0000000000dd'])
    await expect(subject.read(input())).resolves.toEqual({
      status: 'indeterminate',
      reason: 'access',
    })
  })

  it.each([
    ['writer_start', 'ai.reply.generate'],
    ['delivery', 'ai.reply.generate'],
    ['acceptance', 'reply.manage'],
  ] as const)('when the actor lacks the %s permission', async (boundary, missing) => {
    const actor = {
      ...ACTOR,
      effectivePermissions: new Set(
        [...(ACTOR.effectivePermissions ?? [])].filter((p) => p !== missing),
      ),
    } as AuthContext
    const { subject } = check([PROPERTY])
    await expect(subject.read(input({ actor, boundary }))).resolves.toEqual({
      status: 'indeterminate',
      reason: 'access',
    })
  })

  it('when the actor cannot read Review Analysis on the review', async () => {
    const actor = {
      ...ACTOR,
      effectivePermissions: new Set<Permission>(['ai.reply.generate', 'reply.manage']),
    } as AuthContext
    const { subject } = check([PROPERTY])
    await expect(subject.read(input({ actor }))).resolves.toEqual({
      status: 'indeterminate',
      reason: 'access',
    })
  })

  it.each([
    ['another user than the one bound', { actorUserId: userId('someone-else') }],
    ['an actor of another Organization', { organizationId: organizationId('other-org') }],
  ])('when the check names %s', async (_label, change) => {
    const { subject, lookup } = check([PROPERTY])
    await expect(subject.read(input(change))).resolves.toEqual({
      status: 'indeterminate',
      reason: 'access',
    })
    expect(lookup).not.toHaveBeenCalled()
  })

  it('and lets a failed access lookup fail rather than read as clear', async () => {
    const { subject } = check(async () => {
      throw new Error('identity unavailable')
    })
    await expect(subject.read(input())).rejects.toThrow('identity unavailable')
  })
})

describe('the reader refuses a malformed binding before anything else', () => {
  it.each([
    ['a non-UUID connection', { googleConnectionId: 'connection-1' }],
    ['a non-UUID reply input version', { replyInputVersion: 'v1' }],
    ['a non-UUID review', { reviewId: reviewId('review-1') }],
    ['a non-UUID Property', { propertyId: propertyId('property-1') }],
    ['an empty Organization', { organizationId: organizationId('') }],
    ['an unknown boundary', { boundary: 'publication' as never }],
    [
      'an unverified decision',
      { verification: { status: 'manual', reason: 'urgent_conflict' } as never },
    ],
    [
      'a decision that is not the classifier’s shape',
      {
        verification: { ...verified('serious'), decision: { case: 'serious' } } as never,
      },
    ],
    [
      'a case RepKey does not write',
      { verification: { ...verified('serious'), case: 'apology' } as never },
    ],
  ])('such as %s', async (_label, change) => {
    const { subject, lookup } = check([PROPERTY])
    await expect(subject.read(input(change))).resolves.toEqual({
      status: 'indeterminate',
      reason: 'invalid_input',
    })
    expect(lookup).not.toHaveBeenCalled()
  })
})
