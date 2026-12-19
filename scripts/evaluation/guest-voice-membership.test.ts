// Guest Voice membership, checked against reference answers frozen before the interactive
// release (design "Release checks", Accuracy). For each review: is it a serious report,
// with which exact reason and which surviving primary issue (or none)? For each issue and
// sense: exactly which reviews support it?
//
// Truth is the gold v1.1 labels of the synthetic review-analysis v3 test set, read by the
// existing strict loader, the approved selection rule written out again below without any
// production code, and a literal table of the 44 serious answers. The production grouping
// (`groupSeriousConcerns`, `tallyIssues`) is the system under test. A planted error acts on
// its input, the way a wrong analysis would arrive, and must be found even when every total
// still agrees. A manager's correction changes the truth and the input together.
//
// Offline and text-free: no provider, network, database or review text. The provider gates
// are neither imported nor changed. Membership is compared before visibility and access
// filtering; permitted examples are checked by the evidence tests. This measures the checks'
// sensitivity and the grouping's fidelity, never the accuracy of a model.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { groupSeriousConcerns } from '#/contexts/ai/application/read-models/guest-voice-v2-concerns'
import { tallyIssues } from '#/contexts/ai/application/read-models/guest-voice-v2-tally'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceReview,
} from '#/contexts/ai/guest-voice/guest-voice-v2-facts.contracts'
import {
  REVIEW_URGENT_REASONS_V3,
  type ReviewNamesPersonV3,
  type ReviewPolarityV3,
  type ReviewStrengthV3,
  type ReviewUrgentReasonV3,
} from '#/shared/analysis/review-analysis-v3'
import type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
import { parseGoldLabels } from './review-analysis-v3-testset'

// ─── Reference data ─────────────────────────────────────────────────────────

type Reason = ReviewUrgentReasonV3
/** An issue identity: `topic/thing`, `-` for the topic-level issue. An input, not truth. */
type IssueKey = string
type Mention = Readonly<{
  topic: ReviewTopicV3
  polarity: ReviewPolarityV3
  strength: ReviewStrengthV3
  /** Null: the mention belongs to no issue. */
  key: IssueKey | null
  namesPerson: ReviewNamesPersonV3 | null
}>
type Row = Readonly<{ id: string; reason: Reason | null; mentions: readonly Mention[] }>

const issueKey = (topic: string, thing: string | null): IssueKey =>
  `${topic}/${thing ?? '-'}`

const ROWS: readonly Row[] = parseGoldLabels(
  'gold-v1.1.jsonl',
  readFileSync(
    new URL('../../test-fixtures/review-analysis-v3/gold-v1.1.jsonl', import.meta.url),
    'utf8',
  ),
).map((label) => ({
  id: label.id,
  reason: label.urgent?.reason ?? null,
  mentions: label.mentions.map((m) => ({
    topic: m.topic,
    polarity: m.polarity,
    strength: m.strength,
    key: issueKey(m.topic, m.thing),
    namesPerson: m.names_person,
  })),
}))

/**
 * The expected serious groups: reason, then primary issue, then member gold ids. No gold
 * report lacks an issue; the hand cases cover reason-only groups. Frozen 2026-12-17.
 */
const FROZEN_SERIOUS: Readonly<Record<Reason, Readonly<Record<IssueKey, string[]>>>> = {
  safety: {
    'safety/balcony railing': ['cx-0001', 'cx-0009', 'cx-0016', 'cl-0085', 'cu-0001'],
    'safety/steering': ['cx-0024'],
    'safety/minibus door': ['cx-0035'],
    'safety/pedal': ['cx-0044'],
    'safety/boat hull': ['cl-0006'],
    'safety/room': ['cl-0041'],
    'safety/driving': ['cl-0121', 'cu-0014'],
    'safety/lat pulldown': ['cl-0165'],
    'safety/boat': ['cu-0002'],
    'safety/machine cable': ['cu-0003'],
    'safety/wiring': ['cu-0013'],
    'safety/locker': ['cu-0015'],
  },
  health: {
    'food_drink/shellfish stew': ['cx-0036', 'cx-0063'],
    'cleanliness/bed bugs': ['cx-0038', 'cx-0054', 'cl-0082', 'cu-0017'],
    'main_service/hot stone massage': ['cl-0016'],
    'food_drink/food': ['cl-0042'],
    'main_service/eyelash extensions': ['cl-0122'],
    'communication/allergy warning': ['cl-0161', 'cu-0016'],
    'speed_waiting/main course': ['cu-0004'],
    'main_service/hair lightening': ['cu-0005'],
  },
  discrimination: {
    'staff_service/service refusal': ['cx-0064', 'cx-0066'],
    'booking_arrival/room booking': ['cl-0045'],
    'booking_arrival/table assignment': ['cl-0125'],
    'booking_arrival/room': ['cu-0006'],
    'staff_service/-': ['cu-0018'],
  },
  legal_threat: {
    'communication/written complaint': ['cx-0069', 'cx-0079', 'cx-0082'],
    'price_billing/card charge': ['cl-0028'],
    'booking_arrival/membership cancellation': ['cl-0081'],
    'booking_arrival/trip': ['cl-0166'],
    'booking_arrival/reservation': ['cu-0007'],
    'main_service/hair straightening': ['cu-0019'],
  },
}

/** Every (issue, sense) member set of the 419 labels, frozen with the table above. */
const FROZEN_MEMBERSHIP = {
  groups: 470,
  memberships: 1311,
  digest: 'c8d146715d54a1ff41621bdf444b4d5083520338cc78b7b1eef7d91622721f34',
} as const

// ─── Reference rules (independent of production code) ───────────────────────

type Answer = readonly [Reason, IssueKey | null]
type Answers = ReadonlyMap<string, Answer>
type Sense = 'complaint' | 'praise'
/** `key|sense` to the ids of the reviews that support it. */
type Members = ReadonlyMap<string, ReadonlySet<string>>

const STRONGEST_FIRST: readonly ReviewStrengthV3[] = ['strong', 'clear', 'mild']
const SENSE: Readonly<Record<ReviewPolarityV3, Sense | null>> = {
  negative: 'complaint',
  positive: 'praise',
  neutral: null,
}
const everyIssue = (_key: IssueKey): boolean => true

/** The reported problem: a safety complaint first, then the strongest, then the first named. */
function referencePrimaryIndex(row: Row, survives: (key: IssueKey) => boolean) {
  const complaints = row.mentions
    .map((mention, index) => ({ mention, index }))
    .filter(
      ({ mention: m }) => m.polarity === 'negative' && m.key !== null && survives(m.key),
    )
  const safety = complaints.filter(({ mention }) => mention.topic === 'safety')
  const pool = safety.length > 0 ? safety : complaints
  for (const strength of STRONGEST_FIRST) {
    const first = pool.find(({ mention }) => mention.strength === strength)
    if (first) return first.index
  }
  return null
}

function referenceAnswers(rows: readonly Row[], survives = everyIssue): Answers {
  const answers = new Map<string, Answer>()
  for (const row of rows) {
    if (row.reason === null) continue
    const index = referencePrimaryIndex(row, survives)
    answers.set(row.id, [
      row.reason,
      index === null ? null : item(row.mentions, index).key,
    ])
  }
  return answers
}

function referenceMembers(rows: readonly Row[]): Members {
  const members = new Map<string, Set<string>>()
  for (const row of rows) {
    for (const m of row.mentions) {
      const sense = SENSE[m.polarity]
      if (sense === null || m.key === null) continue
      const group = `${m.key}|${sense}`
      members.set(group, new Set([...(members.get(group) ?? []), row.id]))
    }
  }
  return members
}

/** Evaluation proxy for a leading claim: most supporting reviews (three or more), visible. */
function referenceLeader(members: Members, sense: Sense, hidden = new Set<IssueKey>()) {
  const [leader] = [...members]
    .filter(([group, ids]) => {
      const [key = '', of] = group.split('|')
      return of === sense && ids.size >= 3 && !hidden.has(key)
    })
    .sort(([a, x], [b, y]) => y.size - x.size || (a < b ? -1 : 1))
  return leader?.[0] ?? null
}

// ─── The system under test, behind one adapter ──────────────────────────────

type Identity = Readonly<{
  reviewIds: ReadonlyMap<string, string>
  issueIds: ReadonlyMap<IssueKey, string>
}>
type Scope = Readonly<{ hidden?: ReadonlySet<IssueKey>; absent?: ReadonlySet<IssueKey> }>
type Population = Readonly<{
  reviews: readonly GuestVoiceReview[]
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>
  labelOf: ReadonlyMap<string, string>
  keyOf: ReadonlyMap<string, IssueKey>
}>

const uuid = (prefix: string, n: number) =>
  `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`

function identityOf(rows: readonly Row[]): Identity {
  const keys = [...new Set(rows.flatMap((r) => r.mentions.flatMap((m) => m.key ?? [])))]
  return {
    reviewIds: new Map(rows.map((r, i) => [r.id, uuid('b0000000', i + 1)])),
    issueIds: new Map(keys.map((key, i) => [key, uuid('a0000000', i + 1)])),
  }
}

function lookup<K, V>(map: ReadonlyMap<K, V>, key: K, what: string): V {
  const value = map.get(key)
  if (value === undefined) throw new Error(`unknown ${what}: ${String(key)}`)
  return value
}

function toGroup(key: IssueKey, id: string, hidden: boolean): GuestVoiceIssueGroup {
  const [topic, ...thing] = key.split('/')
  const canonicalThing = thing.join('/')
  return {
    id,
    topic: topic as ReviewTopicV3,
    canonicalThing: canonicalThing === '-' ? null : canonicalThing,
    displayName: null,
    hidden,
  }
}

// Unchanged rows keep their converted review and an identity keeps its lookups, so a
// trial converts only what it planted.
const converted = new WeakMap<Identity, WeakMap<Row, GuestVoiceReview>>()
const lookups = new WeakMap<Identity, Omit<Population, 'reviews'>>()

function reviewOf(row: Row, identity: Identity): GuestVoiceReview {
  const cache = converted.get(identity) ?? new WeakMap<Row, GuestVoiceReview>()
  converted.set(identity, cache)
  const known = cache.get(row)
  if (known) return known
  const reviewId = lookup(identity.reviewIds, row.id, 'review')
  const review: GuestVoiceReview = {
    reviewId,
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: Number(reviewId.slice(-12)),
    localDate: '2026-10-15',
    rating: 3,
    urgentReason: row.reason,
    namesAPerson: row.mentions.some((m) => m.namesPerson !== null),
    mentions: row.mentions.map((m, ordinal) => ({
      mentionOrdinal: ordinal,
      topic: m.topic,
      polarity: m.polarity,
      strength: m.strength,
      thing: null,
      cause: null,
      issueGroupId: m.key === null ? null : lookup(identity.issueIds, m.key, 'issue'),
      namesPerson: m.namesPerson,
    })),
  }
  cache.set(row, review)
  return review
}

function groupsOf(identity: Identity, scope: Scope): Population['groups'] {
  return new Map(
    [...identity.issueIds]
      .filter(([key]) => !scope.absent?.has(key))
      .map(([key, id]) => [id, toGroup(key, id, scope.hidden?.has(key) ?? false)]),
  )
}

function lookupsOf(identity: Identity): Omit<Population, 'reviews'> {
  const known = lookups.get(identity)
  if (known) return known
  const built = {
    groups: groupsOf(identity, {}),
    labelOf: new Map([...identity.reviewIds].map(([label, id]) => [id, label])),
    keyOf: new Map([...identity.issueIds].map(([key, id]) => [id, key])),
  }
  lookups.set(identity, built)
  return built
}

function populationOf(
  rows: readonly Row[],
  identity: Identity,
  scope: Scope = {},
): Population {
  const scoped = scope.absent !== undefined || scope.hidden !== undefined
  return {
    ...lookupsOf(identity),
    ...(scoped ? { groups: groupsOf(identity, scope) } : {}),
    reviews: rows.map((row) => reviewOf(row, identity)),
  }
}

function observedAnswers(population: Population): Answers {
  const answers = new Map<string, Answer>()
  for (const { item, reviews } of groupSeriousConcerns(
    population.reviews,
    population.groups,
  )) {
    if (item.reviewCount !== reviews.length)
      throw new Error(`${item.urgentReason}/${item.issueId}: count drift`)
    const key =
      item.issueId === null ? null : lookup(population.keyOf, item.issueId, 'id')
    for (const review of reviews) {
      const id = lookup(population.labelOf, review.reviewId, 'review id')
      if (answers.has(id)) throw new Error(`${id} counts in two serious groups`)
      answers.set(id, [item.urgentReason, key])
    }
  }
  return answers
}

function observedMembers(population: Population): Members {
  const members = new Map<string, Set<string>>()
  for (const tally of tallyIssues(population.reviews).values()) {
    const group = `${lookup(population.keyOf, tally.groupId, 'id')}|${tally.sense}`
    members.set(
      group,
      new Set(tally.reviews.map((r) => lookup(population.labelOf, r.reviewId, 'id'))),
    )
  }
  return members
}

// ─── Comparison ─────────────────────────────────────────────────────────────

type SeriousError = Readonly<{
  id: string
  kind: 'missed' | 'added' | 'reason' | 'issue' | 'reason_and_issue'
}>
type MemberError = Readonly<{ group: string; id: string; kind: 'missing' | 'extra' }>

const sorted = (values: Iterable<string>) => [...values].sort()

function seriousError(id: string, want?: Answer, got?: Answer): SeriousError | null {
  if (want === undefined) return got === undefined ? null : { id, kind: 'added' }
  if (got === undefined) return { id, kind: 'missed' }
  const reason = want[0] !== got[0]
  const issue = want[1] !== got[1]
  if (reason && issue) return { id, kind: 'reason_and_issue' }
  if (reason || issue) return { id, kind: reason ? 'reason' : 'issue' }
  return null
}

function seriousErrors(expected: Answers, observed: Answers): readonly SeriousError[] {
  return sorted(new Set([...expected.keys(), ...observed.keys()])).flatMap(
    (id) => seriousError(id, expected.get(id), observed.get(id)) ?? [],
  )
}

const NO_MEMBERS: ReadonlySet<string> = new Set()
const byGroupThenId = (a: MemberError, b: MemberError) =>
  a.group < b.group ? -1 : a.group > b.group ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/** Every review missing from, or extra in, each issue-and-sense set. */
function memberErrors(expected: Members, observed: Members): readonly MemberError[] {
  const errors: MemberError[] = []
  for (const group of new Set([...expected.keys(), ...observed.keys()])) {
    const want = expected.get(group) ?? NO_MEMBERS
    const got = observed.get(group) ?? NO_MEMBERS
    for (const id of want) if (!got.has(id)) errors.push({ group, id, kind: 'missing' })
    for (const id of got) if (!want.has(id)) errors.push({ group, id, kind: 'extra' })
  }
  return errors.sort(byGroupThenId)
}

/** What a count-only check sees: reviews per (reason, issue) group. */
function answerTotals(answers: Answers): ReadonlyMap<string, number> {
  const totals = new Map<string, number>()
  for (const answer of answers.values()) {
    const group = JSON.stringify(answer)
    totals.set(group, (totals.get(group) ?? 0) + 1)
  }
  return totals
}

/** The groups whose review count differs: what a count-only check would notice. */
const countChanges = (expected: Members, observed: Members) =>
  [...new Set([...expected.keys(), ...observed.keys()])].filter(
    (group) => (expected.get(group)?.size ?? 0) !== (observed.get(group)?.size ?? 0),
  )

function membershipDigest(members: Members): string {
  const canonical = [...members]
    .map(([group, ids]) => [group, sorted(ids)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

/** Errors a candidate run introduced, recovered from a baseline run, or kept. */
function pairedErrors(baseline: readonly string[], candidate: readonly string[]) {
  const before = new Set(baseline)
  const after = new Set(candidate)
  return {
    introduced: sorted([...after].filter((id) => !before.has(id))),
    recovered: sorted([...before].filter((id) => !after.has(id))),
    persisting: sorted([...after].filter((id) => before.has(id))),
  }
}

// ─── Planted changes (pure) ─────────────────────────────────────────────────

const changeRow = (rows: readonly Row[], id: string, change: (row: Row) => Row) =>
  rows.map((row) => (row.id === id ? change(row) : row))
const withReason = (reason: Reason | null) => (row: Row) => ({ ...row, reason })
const withMention = (index: number, change: (m: Mention) => Mention) => (row: Row) => ({
  ...row,
  mentions: row.mentions.map((m, i) => (i === index ? change(m) : m)),
})
const setMention = (index: number, over: Partial<Mention>) =>
  withMention(index, (m) => ({ ...m, ...over }))
const withoutMentions = (keep: (m: Mention, i: number) => boolean) => (row: Row) => ({
  ...row,
  mentions: row.mentions.filter(keep),
})
const otherReasons = (reason: Reason) =>
  REVIEW_URGENT_REASONS_V3.filter((r) => r !== reason)

/** The element at `index`; a test that reads past its data fails loudly, not as an undefined read. */
function item<T>(items: readonly T[], index: number): T {
  const found = items[index]
  if (found === undefined) throw new Error(`No element at ${index} of ${items.length}`)
  return found
}

function primaryOf(row: Row): number {
  const index = referencePrimaryIndex(row, everyIssue)
  if (index === null) throw new Error(`${row.id} has no primary complaint`)
  return index
}

// ─── Shared state of the gold population ────────────────────────────────────

const IDENTITY = identityOf(ROWS)
const FROZEN: Answers = new Map(
  REVIEW_URGENT_REASONS_V3.flatMap((reason) =>
    Object.entries(FROZEN_SERIOUS[reason]).flatMap(([key, ids]) =>
      ids.map((id) => [id, [reason, key]] as const),
    ),
  ),
)
const SERIOUS = ROWS.filter((row) => row.reason !== null)
const CONTROLS = ROWS.filter((row) => row.reason === null)
const REFERENCE_MEMBERS = referenceMembers(ROWS)
/** Reviews that praise and criticise the same issue. */
const MIXED = new Set(
  ROWS.filter((row) =>
    row.mentions.some((m) =>
      (['complaint', 'praise'] as const).every((sense) =>
        REFERENCE_MEMBERS.get(`${m.key}|${sense}`)?.has(row.id),
      ),
    ),
  ).map((row) => row.id),
)
const seriousOf = (rows: readonly Row[], scope?: Scope) =>
  observedAnswers(populationOf(rows, IDENTITY, scope))
/**
 * The serious grouping of the reports alone. A review without a reason can join no group,
 * so trials that add no reason run on the 44 reports (kept even when a trial removes a
 * reason); the controls and every false addition check the full population.
 */
const isReport = (row: Row) => row.reason !== null || FROZEN.has(row.id)
const reportsOf = (rows: readonly Row[], scope?: Scope) =>
  seriousOf(rows.filter(isReport), scope)
const plant = (id: string, change: (row: Row) => Row) => changeRow(ROWS, id, change)
const membersOf = (rows: readonly Row[]) => observedMembers(populationOf(rows, IDENTITY))

describe('frozen reference answers', () => {
  it('reproduce the frozen serious table from the gold labels by the approved rule', () => {
    expect(ROWS).toHaveLength(419)
    expect(seriousErrors(FROZEN, referenceAnswers(ROWS))).toEqual([])
    const totals = REVIEW_URGENT_REASONS_V3.map((reason) =>
      Object.values(FROZEN_SERIOUS[reason]).reduce((n, ids) => n + ids.length, 0),
    )
    expect([FROZEN.size, ...totals]).toEqual([44, 17, 13, 6, 8])
  })

  it('pin every issue member set, with mixed reviews supporting both senses', () => {
    const memberships = [...REFERENCE_MEMBERS.values()].reduce((n, s) => n + s.size, 0)
    expect({
      groups: REFERENCE_MEMBERS.size,
      memberships,
      digest: membershipDigest(REFERENCE_MEMBERS),
    }).toEqual(FROZEN_MEMBERSHIP)
    expect(MIXED.size).toBe(13)
  })
})

describe('unchanged controls', () => {
  it('give every review its frozen serious answer; the 375 others are not serious', () => {
    const observed = seriousOf(ROWS)
    expect(seriousErrors(FROZEN, observed)).toEqual([])
    expect(CONTROLS.filter((row) => observed.has(row.id))).toEqual([])
    expect(CONTROLS).toHaveLength(375)
  })

  it('give every issue and sense exactly its reference members', () => {
    expect(memberErrors(REFERENCE_MEMBERS, membersOf(ROWS))).toEqual([])
  })

  it('keep hidden issues eligible and counted before visibility filtering', () => {
    const hidden = new Set(IDENTITY.issueIds.keys())
    const population = populationOf(ROWS, IDENTITY, { hidden })
    expect(seriousErrors(FROZEN, observedAnswers(population))).toEqual([])
    expect(memberErrors(REFERENCE_MEMBERS, observedMembers(population))).toEqual([])
  })
})

describe('planted serious-report errors are found one by one', () => {
  it('rejects every single reason swap', () => {
    let trials = 0
    for (const row of SERIOUS) {
      for (const reason of otherReasons(row.reason as Reason)) {
        const observed = reportsOf(plant(row.id, withReason(reason)))
        expect(seriousErrors(FROZEN, observed)).toEqual([{ id: row.id, kind: 'reason' }])
        trials++
      }
    }
    expect(trials).toBe(132)
  })

  it('rejects every missed report, safety and health included', () => {
    for (const row of SERIOUS) {
      const observed = reportsOf(plant(row.id, withReason(null)))
      expect(seriousErrors(FROZEN, observed)).toEqual([{ id: row.id, kind: 'missed' }])
    }
    expect(
      SERIOUS.filter((r) => r.reason === 'safety' || r.reason === 'health'),
    ).toHaveLength(30)
  })

  it('rejects every false addition among the labelled controls', () => {
    CONTROLS.forEach((row, i) => {
      const reason = item(REVIEW_URGENT_REASONS_V3, i % REVIEW_URGENT_REASONS_V3.length)
      const observed = seriousOf(plant(row.id, withReason(reason)))
      expect(seriousErrors(FROZEN, observed)).toEqual([{ id: row.id, kind: 'added' }])
    })
  })

  it('rejects every balanced exchange of two reports even though all totals agree', () => {
    let trials = 0
    const kinds = new Set<string>()
    for (const [i, a] of SERIOUS.entries()) {
      for (const b of SERIOUS.slice(i + 1)) {
        const [ka, kb] = [primaryOf(a), primaryOf(b)]
        const keyA = item(a.mentions, ka).key
        const keyB = item(b.mentions, kb).key
        if (a.reason === b.reason && keyA === keyB) continue
        const swap =
          (index: number, reason: Reason | null, key: IssueKey | null) => (row: Row) =>
            setMention(index, { key })(withReason(reason)(row))
        const rows = changeRow(
          plant(a.id, swap(ka, b.reason, keyB)),
          b.id,
          swap(kb, a.reason, keyA),
        )
        const observed = reportsOf(rows)
        expect(answerTotals(observed)).toEqual(answerTotals(FROZEN))
        const errors = seriousErrors(FROZEN, observed)
        expect(errors.map((e) => e.id)).toEqual(sorted([a.id, b.id]))
        errors.forEach((e) => kinds.add(e.kind))
        trials++
      }
    }
    expect(trials).toBe(923)
    // No two gold reports share an issue under different reasons; the hand cases cover that.
    expect(sorted(kinds)).toEqual(['issue', 'reason_and_issue'])
  })
})

describe('hidden, missing and unlinked issues', () => {
  it('moves a report to its next surviving complaint, or to its reason alone', () => {
    let reasonOnly = 0
    for (const row of SERIOUS) {
      const gone = item(row.mentions, primaryOf(row)).key as IssueKey
      const expected = referenceAnswers(ROWS, (key) => key !== gone)
      const observed = reportsOf(ROWS, { absent: new Set([gone]) })
      expect(seriousErrors(expected, observed)).toEqual([])
      const moved = seriousErrors(FROZEN, observed)
      expect(
        moved.every((e) => e.kind === 'issue' && FROZEN.get(e.id)?.[1] === gone),
      ).toBe(true)
      expect(moved.map((e) => e.id)).toContain(row.id)
      if (observed.get(row.id)?.[1] === null) reasonOnly++
    }
    expect(reasonOnly).toBe(1)
  })

  it('ignores a primary mention that belongs to no issue', () => {
    for (const row of SERIOUS) {
      const rows = plant(row.id, setMention(primaryOf(row), { key: null }))
      const observed = reportsOf(rows)
      expect(seriousErrors(referenceAnswers(rows), observed)).toEqual([])
      expect(seriousErrors(FROZEN, observed)).toEqual([{ id: row.id, kind: 'issue' }])
    }
  })
})

describe('planted issue-membership errors are found one by one', () => {
  it('rejects every lost praise and complaint', () => {
    let trials = 0
    for (const row of ROWS) {
      row.mentions.forEach((m, index) => {
        const lost = plant(row.id, setMention(index, { polarity: 'neutral' }))
        expect(memberErrors(REFERENCE_MEMBERS, membersOf(lost))).toEqual([
          { group: `${m.key}|${SENSE[m.polarity]}`, id: row.id, kind: 'missing' },
        ])
        trials++
      })
    }
    expect(trials).toBe(1311)
  })

  it('rejects a reversed mention of every report and every mixed review', () => {
    let trials = 0
    let addsNothing = 0
    for (const row of ROWS.filter((r) => r.reason !== null || MIXED.has(r.id))) {
      row.mentions.forEach((m, index) => {
        const opposite = m.polarity === 'negative' ? 'positive' : 'negative'
        const flipped = plant(row.id, setMention(index, { polarity: opposite }))
        const errors = memberErrors(REFERENCE_MEMBERS, membersOf(flipped))
        // A mixed review already supports the opposite sense: only the loss shows.
        const already = REFERENCE_MEMBERS.get(`${m.key}|${SENSE[opposite]}`)?.has(row.id)
        const expected: MemberError[] = [
          { group: `${m.key}|${SENSE[m.polarity]}`, id: row.id, kind: 'missing' },
          ...(already
            ? []
            : [
                {
                  group: `${m.key}|${SENSE[opposite]}`,
                  id: row.id,
                  kind: 'extra',
                } as const,
              ]),
        ]
        expect(errors).toEqual(expected.sort(byGroupThenId))
        if (already) addsNothing++
        trials++
      })
    }
    expect({ trials, addsNothing }).toEqual({ trials: 271, addsNothing: 26 })
  })

  it('rejects balanced exchanges between two complaint groups', () => {
    const complaints = ROWS.flatMap((row) =>
      row.mentions.flatMap((m, index) =>
        m.polarity === 'negative' && m.key !== null ? [{ row, index, key: m.key }] : [],
      ),
    )
    const supports = (row: Row, key: IssueKey) =>
      REFERENCE_MEMBERS.get(`${key}|complaint`)?.has(row.id) ?? false
    let trials = 0
    for (const [i, a] of complaints.entries()) {
      const b = complaints[i + 1]
      if (!b || a.row === b.row || a.key === b.key) continue
      if (supports(a.row, b.key) || supports(b.row, a.key)) continue
      const one = plant(a.row.id, setMention(a.index, { key: b.key }))
      const rows = changeRow(one, b.row.id, setMention(b.index, { key: a.key }))
      const observed = membersOf(rows)
      expect(countChanges(REFERENCE_MEMBERS, observed)).toEqual([])
      expect(memberErrors(REFERENCE_MEMBERS, observed)).toHaveLength(4)
      trials++
    }
    expect(trials).toBe(249)
  })
})

describe('manager corrections change the truth and the input together', () => {
  it('follow a removed or "not a problem" primary complaint to the next one', () => {
    for (const row of SERIOUS) {
      const index = primaryOf(row)
      const removed = plant(
        row.id,
        withoutMentions((_, i) => i !== index),
      )
      const notAProblem = plant(row.id, setMention(index, { polarity: 'neutral' }))
      for (const corrected of [removed, notAProblem]) {
        const observed = reportsOf(corrected)
        expect(seriousErrors(referenceAnswers(corrected), observed)).toEqual([])
        expect(seriousErrors(FROZEN, observed)).toEqual([{ id: row.id, kind: 'issue' }])
        const members = membersOf(corrected)
        expect(memberErrors(referenceMembers(corrected), members)).toEqual([])
      }
    }
  })

  it('keep a report with every complaint removed as its reason alone', () => {
    for (const row of SERIOUS) {
      const corrected = plant(
        row.id,
        withoutMentions((m) => m.polarity !== 'negative'),
      )
      expect(reportsOf(corrected).get(row.id)).toEqual([row.reason, null])
    }
  })
})

// ─── Fixed hand cases with literal answers ──────────────────────────────────

const mention = (
  key: IssueKey,
  polarity: ReviewPolarityV3 = 'negative',
  strength: ReviewStrengthV3 = 'clear',
): Mention => ({
  topic: key.split('/')[0] as ReviewTopicV3,
  polarity,
  strength,
  key,
  namesPerson: null,
})
const row = (id: string, reason: Reason | null, mentions: Mention[] = []): Row => ({
  id,
  reason,
  mentions,
})
const DUST = 'cleanliness/dust'
const BUGS = 'cleanliness/bed bugs'
const ROOM = 'cleanliness/room'
const LIFT = 'facilities_equipment/lift'

function handCase(rows: readonly Row[], scope: Scope = {}, identity = identityOf(rows)) {
  const population = populationOf(rows, identity, scope)
  return { serious: observedAnswers(population), members: observedMembers(population) }
}

describe('fixed hand cases', () => {
  it('count one health report beside two dust complaints', () => {
    const rows = [
      row('dust-1', null, [mention(DUST)]),
      row('dust-2', null, [mention(DUST)]),
      row('bites', 'health', [mention(BUGS, 'negative', 'strong')]),
    ]
    const { serious, members } = handCase(rows)
    expect([...serious]).toEqual([['bites', ['health', BUGS]]])
    expect(sorted(members.get(`${DUST}|complaint`) ?? [])).toEqual(['dust-1', 'dust-2'])
  })

  it('separate reason and issue targets, keep hidden issues, and catch an exchange', () => {
    const base = [
      row('r1', 'health', [mention(ROOM)]),
      row('r2', 'health', [mention(LIFT)]),
      row('r3', 'safety'),
    ]
    const identity = identityOf(base)
    const scope = { hidden: new Set([LIFT]) }
    const original = handCase(base, scope, identity).serious
    expect(Object.fromEntries(original)).toEqual({
      r1: ['health', ROOM],
      r2: ['health', LIFT],
      r3: ['safety', null],
    })
    const swapped = handCase(
      [
        row('r1', 'health', [mention(LIFT)]),
        row('r2', 'health', [mention(ROOM)]),
        item(base, 2),
      ],
      scope,
      identity,
    ).serious
    expect(answerTotals(swapped)).toEqual(answerTotals(original))
    expect(seriousErrors(original, swapped).map((e) => e.id)).toEqual(['r1', 'r2'])
    const corrected = handCase(
      [row('r1', 'health'), item(base, 1), item(base, 2)],
      scope,
      identity,
    ).serious
    expect(corrected.get('r1')).toEqual(['health', null])
    expect(seriousErrors(original, corrected)).toEqual([{ id: 'r1', kind: 'issue' }])
  })

  it('catch two reports on one issue that exchange their reasons', () => {
    const base = [
      row('health', 'health', [mention(ROOM)]),
      row('legal', 'legal_threat', [mention(ROOM)]),
    ]
    const identity = identityOf(base)
    const original = handCase(base, {}, identity).serious
    const exchanged = handCase(
      [
        row('health', 'legal_threat', [mention(ROOM)]),
        row('legal', 'health', [mention(ROOM)]),
      ],
      {},
      identity,
    ).serious
    expect(answerTotals(exchanged)).toEqual(answerTotals(original))
    expect(seriousErrors(original, exchanged)).toEqual([
      { id: 'health', kind: 'reason' },
      { id: 'legal', kind: 'reason' },
    ])
  })

  it('choose safety first, then strength, then the first named', () => {
    const rows = [
      row('safety-first', 'health', [
        mention(ROOM, 'negative', 'strong'),
        mention('safety/stairs', 'negative', 'mild'),
      ]),
      row('strongest', 'health', [
        mention(ROOM, 'negative', 'mild'),
        mention(LIFT, 'negative', 'strong'),
      ]),
      row('first-named', 'legal_threat', [
        mention(LIFT),
        mention(ROOM),
        mention(DUST, 'positive', 'strong'),
      ]),
    ]
    expect(Object.fromEntries(handCase(rows).serious)).toEqual({
      'safety-first': ['health', 'safety/stairs'],
      strongest: ['health', LIFT],
      'first-named': ['legal_threat', LIFT],
    })
  })

  it('count a repeated review once, and a mixed review in both senses', () => {
    const mixed = row('mixed', 'health', [mention(ROOM, 'positive'), mention(ROOM)])
    const population = populationOf([mixed], identityOf([mixed]))
    const repeated = {
      ...population,
      reviews: [...population.reviews, ...population.reviews],
    }
    expect([...observedAnswers(repeated)]).toEqual([['mixed', ['health', ROOM]]])
    const { members } = handCase([mixed])
    expect(sorted(members.keys())).toEqual([`${ROOM}|complaint`, `${ROOM}|praise`])
  })

  it('detect an error that changes the leading complaint or strength', () => {
    const ids = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) => `${prefix}${i}`)
    const base = [
      ...ids('x', 4).map((id) => row(id, null, [mention(ROOM)])),
      ...ids('y', 3).map((id) => row(id, null, [mention(LIFT)])),
      ...ids('z', 5).map((id) => row(id, null, [mention(DUST)])),
      ...ids('p', 3).map((id) =>
        row(id, null, [mention('food_drink/breakfast', 'positive')]),
      ),
      ...ids('q', 3).map((id) => row(id, null, [mention('staff_service/-', 'positive')])),
    ]
    const identity = identityOf(base)
    const hidden = new Set([DUST])
    const reference = referenceMembers(base)
    expect(referenceLeader(reference, 'complaint', hidden)).toBe(`${ROOM}|complaint`)
    expect(referenceLeader(reference, 'praise', hidden)).toBe(
      'food_drink/breakfast|praise',
    )
    const planted = [
      changeRow(base, 'x0', setMention(0, { key: LIFT })),
      changeRow(base, 'p0', setMention(0, { polarity: 'neutral' })),
    ]
    const observed = planted.map((rows) => handCase(rows, { hidden }, identity).members)
    const complaint = item(observed, 0)
    const praise = item(observed, 1)
    expect(memberErrors(reference, complaint)).toHaveLength(2)
    expect(referenceLeader(complaint, 'complaint', hidden)).toBe(`${LIFT}|complaint`)
    expect(memberErrors(reference, praise)).toHaveLength(1)
    expect(referenceLeader(praise, 'praise', hidden)).toBe('staff_service/-|praise')
  })
})

describe('errors introduced and recovered are reported separately', () => {
  it('compare a candidate with a baseline against the same frozen answers', () => {
    const plant = (changes: readonly (readonly [string, Reason | null])[]) =>
      changes.reduce(
        (rows, [id, reason]) => changeRow(rows, id, withReason(reason)),
        ROWS,
      )
    const baseline = seriousOf(
      plant([
        ['cx-0001', 'health'],
        ['cx-0009', null],
        ['cx-0002', 'safety'],
      ]),
    )
    const candidate = seriousOf(
      plant([
        ['cx-0009', null],
        ['cl-0006', 'legal_threat'],
        ['cx-0003', 'health'],
      ]),
    )
    const ids = (answers: Answers) => seriousErrors(FROZEN, answers).map((e) => e.id)
    expect(pairedErrors(ids(baseline), ids(candidate))).toEqual({
      introduced: ['cl-0006', 'cx-0003'],
      recovered: ['cx-0001', 'cx-0002'],
      persisting: ['cx-0009'],
    })
    const lose = (id: string) =>
      changeRow(
        ROWS,
        id,
        withMention(0, (m) => ({ ...m, polarity: 'neutral' })),
      )
    const memberIds = (rows: readonly Row[]) =>
      memberErrors(REFERENCE_MEMBERS, membersOf(rows)).map((e) => `${e.group}|${e.id}`)
    const paired = pairedErrors(memberIds(lose('cx-0002')), memberIds(lose('cx-0003')))
    expect(
      [paired.introduced, paired.recovered, paired.persisting].map((l) => l.length),
    ).toEqual([1, 1, 0])
  })
})
