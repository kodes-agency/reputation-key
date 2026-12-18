// The Guest Voice refresh load benchmark runs outside CI on its own PostgreSQL
// and Redis. Use `pnpm test:load` to measure in real time
// whether the approved periodic page read slows the import writer down.
//
// Each run imports the same synthetic Property through the capacity rig (real feed,
// hand-out, pump, analysis use case, settlement and Redis admission; a seeded latency
// stub for the provider) while tabs read Guest Voice through the real server functions
// as a signed-in member. Timer off reads once on entry; timer on replays
// `nextGuestVoiceReadDelayMillis` from each completed read. Runs come in pairs on
// identical data and provider delays, the order alternating per pair. Writer
// transactions are timed on the pool by async role, lock waits come from pg_locks with
// their blockers, settlement from the aggregate's rows, read cost from each response and
// the app's own `request complete` telemetry. No customer data, network or tracking.
// See the operations runbook for the browser checks. Run one workload per process:
//   LOAD_SCALE=0.02 pnpm test:load src/contexts/ai/guest-voice/guest-voice-refresh.load.test.ts -t "one visible tab"
// Each workload writes test-results/load/guest-voice-refresh-<workload>.json after every run.

import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { Client, type PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import { getPool } from '#/shared/db/pool'
import { withLastOwnerGuardDisabled } from '#/shared/db/disable-guard-triggers'
import { getLogger } from '#/shared/observability/logger'
import {
  setupServerFunctionHarness,
  type TestMember,
} from '#/shared/testing/server-function-harness'
import { AI_BACKGROUND_ANALYSES_PER_MINUTE } from '../domain/admission-lanes'
import { readLoadScale, scaledCount } from '../replay/capacity-load-scale.test-fixtures'
import {
  analyzeLoadTables,
  createProperties,
  enableReviewAnalysis,
  loadOrganizationId,
  openExecutionControls,
  queueEnrollments,
  seedReviews,
} from '../replay/capacity-seed.test-fixtures'
import {
  countSettled,
  countStoredAnalyses,
  readSettlementTimes,
  settledOrStalled,
  sustainedPerMinute,
  waitUntil,
} from '../replay/capacity-measure.test-fixtures'
import { configureWorkerPool, createLoadRig } from '../replay/capacity-rig.test-fixtures'
import { quantile } from '../replay/capacity-report.test-fixtures'
import {
  compareGuestVoiceImports,
  TOLERANCES,
  type ImportMeasures,
} from './guest-voice-refresh-comparison.test-fixtures'
import { GUEST_VOICE_CONTRACT } from './contracts'
import { nextGuestVoiceReadDelayMillis } from './guest-voice-reads.contracts'

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)
import { getGuestVoiceV2Fn } from '../server/guest-voice-v2'
import { getGuestVoiceDetailFn } from '../server/guest-voice-details'

/** The page as the browser receives it: the validated coverage-v1 variants. */
type GuestVoicePage = Awaited<ReturnType<typeof getGuestVoiceV2Fn>>

// ---------------------------------------------------------------- declared workload

const SCALE = readLoadScale(process.env)
const MINUTE = 60_000
/** One Property's import; at full scale its 365 days hold exactly the 10,000-row read limit. */
const REVIEWS = scaledCount(10_000, SCALE, 120)
/** Every review inside the selected year, so the timer has selected work for the whole import. */
const RECENT_SHARE = 1
/** An explicit range stays explicit: the selected period is the year, not the first 60 comments. */
const RANGE = '365d'
/** The drawer a tab keeps open: the topic every synthetic analysis complains about. */
const DRAWER_TARGET = { kind: 'topic', topic: 'food_drink' } as const
/** Paired runs (timer off + on) per workload; a smoke run does one pair and judges nothing. */
const PAIRS = SCALE >= 1 ? 3 : 1
const JUDGED = SCALE >= 1 && PAIRS >= 2
const LATENCY_SEED = 20_261_217
const STALL_MINUTES = 3
/** After the server settles, the longest scheduled wait plus a slow read; a tab still reading then is unfinished. */
const SETTLED_GRACE_MILLIS = 2 * MINUTE
const LOCK_SAMPLE_MILLIS = 250
/** A run that sustains half the background rate finishes inside this, with five minutes' grace. */
const IMPORT_TIMEOUT_MILLIS =
  Math.ceil(REVIEWS / (AI_BACKGROUND_ANALYSES_PER_MINUTE * 0.5) + 5) * MINUTE
const RESULTS_DIRECTORY = join(process.cwd(), 'test-results', 'load')

type TabPlan = Readonly<{ startOffsetMillis: number; drawer: boolean }>
type Workload = Readonly<{ key: string; title: string; tabs: readonly TabPlan[] }>

const WORKLOADS: readonly Workload[] = [
  {
    key: 'one-tab',
    title: 'one visible tab',
    tabs: [{ startOffsetMillis: 0, drawer: false }],
  },
  {
    key: 'three-tabs-drawer',
    title: 'three tabs, one with an open drawer',
    // Staggered so three tabs are not one synchronised burst; the same in every run.
    tabs: [
      { startOffsetMillis: 0, drawer: true },
      { startOffsetMillis: 5_000, drawer: false },
      { startOffsetMillis: 11_000, drawer: false },
    ],
  },
]

type Mode = 'off' | 'on'

// ------------------------------------------------------------- process-wide taps

// The pool is sized as the worker sizes its own, before anything uses it.
const POOL_CONNECTIONS = configureWorkerPool()

type Role = 'reader' | 'writer' | 'probe'
const roleScope = new AsyncLocalStorage<Role>()
const asRole = <T>(role: Role, work: () => Promise<T>) => roleScope.run(role, work)

const BEGIN = /^\s*(?:begin|start\s+transaction)\b/iu
const END = /^\s*(?:commit|end|rollback)\s*;?\s*$/iu

/**
 * Times every transaction on the shared pool and remembers which role each busy backend
 * serves, for the lock sampler. It wraps a client's `query` once, on its first checkout;
 * the statement, its arguments and its result are passed through unchanged.
 */
function createTransactionTap() {
  const wrapped = new WeakSet<object>()
  const busy = new Map<number, Role>()
  let sink: ((role: Role, millis: number) => void) | undefined
  getPool().on('acquire', (client: PoolClient) => {
    if (wrapped.has(client)) return
    wrapped.add(client)
    const query = client.query.bind(client) as (...args: unknown[]) => unknown
    let openedAt: number | undefined
    let openedBy: Role = 'writer'
    client.query = ((...args: unknown[]) => {
      const [first] = args
      const raw =
        typeof first === 'object' && first !== null
          ? (first as { text?: unknown }).text
          : first
      const text = typeof raw === 'string' ? raw : undefined
      const role = roleScope.getStore() ?? 'writer'
      const pid = (client as { processID?: number }).processID
      if (text !== undefined && BEGIN.test(text)) {
        openedAt = performance.now()
        openedBy = role
      }
      if (pid !== undefined) busy.set(pid, openedAt === undefined ? role : openedBy)
      const settle = () => {
        if (text !== undefined && END.test(text) && openedAt !== undefined) {
          sink?.(openedBy, performance.now() - openedAt)
          openedAt = undefined
        }
        if (openedAt === undefined && pid !== undefined) busy.delete(pid)
      }
      const result = query(...args)
      if (result instanceof Promise) void result.then(settle, settle)
      else settle()
      return result
    }) as typeof client.query
  })
  return {
    busy: busy as ReadonlyMap<number, Role>,
    record(target: ((role: Role, millis: number) => void) | undefined) {
      sink = target
    },
  }
}

type RequestLine = Readonly<{
  fn: string
  duration: number
  dbStatements: number
  dbTransactionMs: number
}>

/**
 * The app's own telemetry: every log line, as pino writes it, lands here instead of
 * stdout. `request complete` lines of the two Guest Voice functions are kept; warnings
 * and errors are counted by their fixed message.
 */
function createTelemetryTap() {
  let lines: RequestLine[] = []
  let alerts = new Map<string, number>()
  let probes = 0
  const write = (raw: string) => {
    for (const text of raw.split('\n')) {
      if (text.trim() === '') continue
      let line: Record<string, unknown>
      try {
        line = JSON.parse(text) as Record<string, unknown>
      } catch {
        continue
      }
      if (line.msg === TELEMETRY_PROBE) probes += 1
      const level = String(line.level)
      if (level === 'warn' || level === 'error' || level === 'fatal') {
        const label = `${level} ${String(line.msg)}`
        alerts.set(label, (alerts.get(label) ?? 0) + 1)
      }
      if (line.msg !== 'request complete') continue
      if (line.fn !== 'ai.getGuestVoiceV2' && line.fn !== 'ai.getGuestVoiceDetail')
        continue
      lines.push({
        fn: line.fn,
        duration: Number(line.duration ?? 0),
        dbStatements: Number(line.dbStatements ?? 0),
        dbTransactionMs: Number(line.dbTransactionMs ?? 0),
      })
    }
  }
  return {
    stream: { write },
    probes: () => probes,
    /** What arrived since the last take, and a fresh start. */
    take() {
      const taken = { lines, alerts: Object.fromEntries(alerts) }
      lines = []
      alerts = new Map()
      return taken
    },
  }
}

const TELEMETRY_PROBE = 'guest voice refresh load: telemetry probe'
const telemetry = createTelemetryTap()
// The first getLogger call fixes the destination; the probe in beforeAll proves it did.
getLogger(telemetry.stream)
const transactions = createTransactionTap()

// ------------------------------------------------------------------ lock sampler

type LockWait = {
  role: Role | 'unknown'
  locktype: string
  waitedMillis: number
  blockers: Set<string>
}

const LOCK_WAITS_SQL = `
  SELECT l.pid, l.locktype, l.waitstart::text AS since,
         (extract(epoch FROM clock_timestamp() - l.waitstart) * 1000)::float8 AS waited,
         pg_blocking_pids(l.pid) AS blockers
  FROM pg_locks AS l
  WHERE NOT l.granted AND l.waitstart IS NOT NULL AND l.pid <> pg_backend_pid()`

/** Samples ungranted locks until stopped. A wait shorter than one interval can be missed. */
async function startLockSampler() {
  const client = new Client({
    connectionString: getEnv().DATABASE_URL,
    application_name: 'guest-voice-refresh-load-sampler',
  })
  await client.connect()
  const waits = new Map<string, LockWait>()
  const state = {
    samples: 0,
    failures: 0,
    poolWaitingMax: 0,
    poolWaitingSum: 0,
    stopped: false,
  }
  const loop = (async () => {
    while (!state.stopped) {
      try {
        const { rows } = await client.query<{
          pid: number
          locktype: string
          since: string
          waited: number
          blockers: number[]
        }>(LOCK_WAITS_SQL)
        for (const row of rows) {
          const key = `${row.pid}|${row.since}|${row.locktype}`
          const wait = waits.get(key) ?? {
            role: transactions.busy.get(row.pid) ?? 'unknown',
            locktype: row.locktype,
            waitedMillis: 0,
            blockers: new Set<string>(),
          }
          wait.waitedMillis = Math.max(wait.waitedMillis, row.waited)
          for (const pid of row.blockers)
            wait.blockers.add(transactions.busy.get(pid) ?? 'unknown')
          waits.set(key, wait)
        }
      } catch {
        state.failures += 1
      }
      state.samples += 1
      const waiting = getPool().waitingCount
      state.poolWaitingMax = Math.max(state.poolWaitingMax, waiting)
      state.poolWaitingSum += waiting
      await new Promise((resolve) => setTimeout(resolve, LOCK_SAMPLE_MILLIS))
    }
  })()
  return {
    async stop() {
      state.stopped = true
      await loop
      await client.end()
      const of = (role: Role) => [...waits.values()].filter((wait) => wait.role === role)
      const summarise = (list: readonly LockWait[]) => ({
        count: list.length,
        totalMillis: round(list.reduce((sum, wait) => sum + wait.waitedMillis, 0)),
        ...distribution(list.map((wait) => wait.waitedMillis)),
        blockedByReader: list.filter((wait) => wait.blockers.has('reader')).length,
        byLockType: countBy(list.map((wait) => wait.locktype)),
      })
      return {
        samples: state.samples,
        sampleFailures: state.failures,
        writer: summarise(of('writer')),
        reader: summarise(of('reader')),
        poolWaitingMax: state.poolWaitingMax,
        poolWaitingMean: round(state.poolWaitingSum / Math.max(1, state.samples)),
      }
    },
  }
}

// ------------------------------------------------------------------------ figures

const round = (value: number) => Math.round(value * 10) / 10

function distribution(values: readonly number[]) {
  if (values.length === 0) return { n: 0, median: null, p95: null, max: null }
  return {
    n: values.length,
    median: round(quantile(values, 0.5)),
    // Keep gate inputs at full precision. Only the displayed ratios are rounded.
    p95: quantile(values, 0.95),
    max: round(values.reduce((max, value) => Math.max(max, value))),
  }
}

const countBy = (values: readonly string[]) =>
  values.reduce<Record<string, number>>((c, v) => ({ ...c, [v]: (c[v] ?? 0) + 1 }), {})

function errorKind(error: unknown): string {
  for (let current: unknown = error, depth = 0; depth < 6; depth += 1) {
    if (typeof current !== 'object' || current === null) break
    const { code, cause } = current as { code?: unknown; cause?: unknown }
    if (code === '57014') return 'statement_timeout'
    if (code === '55P03') return 'lock_timeout'
    if (code === '40P01') return 'deadlock'
    current = cause
  }
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number') return `http_${status}`
  return error instanceof Error ? error.name : 'unknown'
}

// ------------------------------------------------------------------- browser tabs

type ReadRecord = Readonly<{
  kind: 'page' | 'detail'
  tab: number
  startedAt: number
  finishedAt: number
  outcome: string
  bytes: number
  gzipBytes: number
}>

type TabEnd = Readonly<{
  tab: number
  stoppedBy: 'timer_off' | 'schedule' | 'read_failed' | 'deadline'
  stoppedAt: number
  /** First page read accounting for the entire import as assessed. */
  visibleSettlementAt: number | null
  detailSkippedNoBounds: number
}>

type TabContext = Readonly<{
  mode: Mode
  member: TestMember
  propertyId: string
  startedAt: number
  records: ReadRecord[]
  stop: Readonly<{ promise: Promise<void>; stopped: () => boolean }>
}>

const harness = setupServerFunctionHarness()

/** Waits, or returns early once the run says stop. */
async function pause(millis: number, stop: TabContext['stop']): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  await Promise.race([
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, Math.max(0, millis))
    }),
    stop.promise,
  ])
  clearTimeout(timer)
}

function selectedPeriod(page: GuestVoicePage) {
  return 'coverage' in page ? page.coverage.selected : null
}

function showsSettled(page: GuestVoicePage): boolean {
  const breakdown = selectedPeriod(page)?.breakdown
  return (
    breakdown?.status === 'known' &&
    breakdown.pendingTextReviewCount === 0 &&
    breakdown.analysedTextReviewCount === REVIEWS
  )
}

/** One read as a signed-in reader, timed and sized; never throws. */
async function read<T>(
  context: TabContext,
  tab: number,
  kind: ReadRecord['kind'],
  call: () => Promise<T>,
): Promise<T | undefined> {
  const startedAt = Date.now() - context.startedAt
  let value: T | undefined
  let outcome: string
  try {
    value = await asRole('reader', () => harness.callAs(context.member, call))
    const status = (value as { status?: unknown }).status
    outcome = typeof status === 'string' ? status : 'unrecognised'
  } catch (error) {
    outcome = `error:${errorKind(error)}`
  }
  const json = value === undefined ? '' : JSON.stringify(value)
  context.records.push({
    kind,
    tab,
    startedAt,
    finishedAt: Date.now() - context.startedAt,
    outcome,
    bytes: Buffer.byteLength(json),
    gzipBytes: json === '' ? 0 : gzipSync(json).length,
  })
  return value
}

/**
 * One tab: the page read on entry, then (timer on) the approved schedule from each
 * completed page read. A tab with a drawer refreshes its detail after every page read,
 * one detail at a time, as the drawer does. Reads in one tab never overlap.
 */
async function runTab(context: TabContext, tab: number, plan: TabPlan): Promise<TabEnd> {
  await pause(plan.startOffsetMillis, context.stop)
  let completed = 0
  let visibleSettlementAt: number | null = null
  let detailSkippedNoBounds = 0
  let drawer: Promise<unknown> = Promise.resolve()
  const end = (stoppedBy: TabEnd['stoppedBy']) =>
    drawer.then(() => ({
      tab,
      stoppedBy,
      stoppedAt: Date.now() - context.startedAt,
      visibleSettlementAt,
      detailSkippedNoBounds,
    }))
  for (;;) {
    if (context.stop.stopped()) return end('deadline')
    const page = await read(context, tab, 'page', () =>
      getGuestVoiceV2Fn({
        data: {
          propertyId: context.propertyId,
          range: RANGE,
          contract: GUEST_VOICE_CONTRACT,
        },
      }),
    )
    if (page === undefined) return end('read_failed')
    const finishedAt = Date.now()
    completed += 1
    if (visibleSettlementAt === null && showsSettled(page))
      visibleSettlementAt = finishedAt - context.startedAt
    if (plan.drawer) {
      const period = selectedPeriod(page)
      if (period === null) detailSkippedNoBounds += 1
      else
        drawer = drawer.then(() =>
          read(context, tab, 'detail', () =>
            getGuestVoiceDetailFn({
              data: {
                propertyId: context.propertyId,
                range: RANGE,
                startLocalDate: period.startLocalDate,
                endLocalDate: period.endLocalDate,
                target: DRAWER_TARGET,
                contract: GUEST_VOICE_CONTRACT,
              },
            }),
          ),
        )
    }
    if (context.mode === 'off') return end('timer_off')
    const delay = nextGuestVoiceReadDelayMillis(page, completed)
    if (delay === null) return end('schedule')
    await pause(delay - (Date.now() - finishedAt), context.stop)
  }
}

/** Overlapping reads of the same kind in a tab. A page and its detail use different keys. */
function overlappingReads(records: readonly ReadRecord[]): number {
  let overlaps = 0
  const lastFinish = new Map<string, number>()
  for (const record of [...records].sort((a, b) => a.startedAt - b.startedAt)) {
    const key = record.tab + '/' + record.kind
    if (record.startedAt < (lastFinish.get(key) ?? -1)) overlaps += 1
    lastFinish.set(key, record.finishedAt)
  }
  return overlaps
}

const sized = (values: readonly number[]) => ({
  total: values.reduce((sum, value) => sum + value, 0),
  ...distribution(values),
})

function describeReads(records: readonly ReadRecord[], kind: ReadRecord['kind']) {
  const of = records.filter((record) => record.kind === kind)
  const ok = of.filter(
    (record) =>
      !record.outcome.startsWith('error') &&
      !['disabled', 'failed', 'unknown_total', 'unrecognised'].includes(record.outcome),
  )
  return {
    count: of.length,
    answered: ok.length,
    outcomes: countBy(of.map((record) => record.outcome)),
    timeouts: of.filter((r) => r.outcome.endsWith('_timeout')).length,
    latencyMillis: distribution(of.map((r) => r.finishedAt - r.startedAt)),
    bytes: sized(ok.map((r) => r.bytes)),
    gzipBytes: sized(ok.map((r) => r.gzipBytes)),
  }
}

function describeTelemetry(lines: readonly RequestLine[], fn: string) {
  const of = lines.filter((line) => line.fn === fn)
  return {
    lines: of.length,
    durationMillis: distribution(of.map((line) => line.duration)),
    dbTransactionMillis: distribution(of.map((line) => line.dbTransactionMs)),
    dbStatements: distribution(of.map((line) => line.dbStatements)),
  }
}

// --------------------------------------------------------------------------- runs

const RUN_PATTERN = loadOrganizationId('gv-%')

const CLEAR_RUN_STATEMENTS = [
  'DELETE FROM ai_review_analysis_backlog WHERE organization_id LIKE $1',
  `DELETE FROM event_consumer_receipts WHERE event_id IN
     (SELECT id FROM outbox_events WHERE organization_id LIKE $1)`,
  'DELETE FROM outbox_events WHERE organization_id LIKE $1',
  'DELETE FROM properties WHERE organization_id LIKE $1',
  'DELETE FROM ai_operations WHERE organization_id LIKE $1',
  'DELETE FROM member WHERE "organizationId" LIKE $1',
  'DELETE FROM organization WHERE id LIKE $1',
]

/** Everything a run left, by the only legal order; the Organization's owner is a member. */
async function clearRunData(organizationPattern: string): Promise<void> {
  await withLastOwnerGuardDisabled(harness.pool(), async (client) => {
    for (const statement of CLEAR_RUN_STATEMENTS)
      await client.query(statement, [organizationPattern])
  })
  // Every run starts on the same tables: no dead rows from the previous one, fresh plans.
  await harness.pool().query('VACUUM (ANALYZE)')
}

async function leftoverBacklog(organization: string): Promise<Record<string, number>> {
  const result = await getDb().execute<{ state: string; count: string }>(sql`
    SELECT state, count(*)::text AS count FROM ai_review_analysis_backlog
    WHERE organization_id = ${organization} GROUP BY state`)
  return Object.fromEntries(result.rows.map((row) => [row.state, Number(row.count)]))
}

type RunInput = Readonly<{ workload: Workload; mode: Mode; pair: number; order: number }>

/** Seeds one import, runs the worker and the tabs until both are done, and measures. */
async function runOnce(input: RunInput) {
  const db = getDb()
  const organizationId = loadOrganizationId(
    `gv-${input.workload.key}-${input.pair}-${input.mode}`,
  )
  const organization = await harness.seedOrganization({ id: organizationId })
  const member = await harness.seedMember(organization, 'AccountAdmin')
  const [propertyId] = await createProperties(db, { organizationId, count: 1 })
  if (propertyId === undefined) throw new Error('no Property was created')
  const scope = { organizationId, propertyId }
  await seedReviews(db, {
    organizationId,
    propertyIds: [propertyId],
    reviewsPerProperty: REVIEWS,
    recentShare: RECENT_SHARE,
    anchorEpochMillis: Math.floor(Date.now() / 1_000) * 1_000,
    provenance: 'readable',
  })
  const lineages = await enableReviewAnalysis(db, [scope])
  await analyzeLoadTables()

  const rig = await createLoadRig({ latencySeed: LATENCY_SEED + input.pair })
  const writerTransactions: number[] = []
  const readerTransactions: number[] = []
  telemetry.take()
  const sampler = await startLockSampler()
  let release = () => {}
  let stopped = false
  const stop = {
    promise: new Promise<void>((resolve) => {
      release = resolve
    }),
    stopped: () => stopped,
  }
  const halt = () => {
    stopped = true
    release()
  }
  const startedAt = Date.now()
  const context: TabContext = {
    mode: input.mode,
    member,
    propertyId,
    startedAt,
    records: [],
    stop,
  }
  const progress = settledOrStalled(
    () => asRole('probe', () => countSettled(db, [organizationId])),
    REVIEWS,
    STALL_MINUTES * MINUTE,
  )
  let tabEnds: TabEnd[]
  let lockWaits: Awaited<ReturnType<Awaited<ReturnType<typeof startLockSampler>>['stop']>>
  transactions.record((role, millis) => {
    if (role === 'writer') writerTransactions.push(millis)
    else if (role === 'reader') readerTransactions.push(millis)
  })
  try {
    await queueEnrollments(db, [scope], lineages)
    rig.startRelay()
    rig.startDrain()
    rig.startSweep()
    await rig.openEnrollments([scope])
    const tabs = Promise.all(
      input.workload.tabs.map((plan, tab) => runTab(context, tab, plan)),
    )
    await waitUntil(() => progress.done(), {
      timeoutMillis: IMPORT_TIMEOUT_MILLIS,
      pollMillis: 5_000,
    })
    const deadline = setTimeout(halt, SETTLED_GRACE_MILLIS)
    tabEnds = await tabs
    clearTimeout(deadline)
  } finally {
    halt()
    transactions.record(undefined)
    await rig.close()
    lockWaits = await sampler.stop()
  }
  const finishedAt = Date.now()
  const settlementTimes = await asRole('probe', () =>
    readSettlementTimes(db, [organizationId]),
  )
  const sustained = sustainedPerMinute(settlementTimes)
  const relative = settlementTimes.map((time) => time - startedAt)
  const serverSettledAt = relative.length === REVIEWS ? (relative.at(-1) ?? null) : null
  const stored = await asRole('probe', () => countStoredAnalyses(db, [organizationId]))
  const backlog = await asRole('probe', () => leftoverBacklog(organizationId))
  const taken = telemetry.take()
  const records = context.records
  const pageReads = records.filter((r) => r.kind === 'page')
  const run = {
    workload: input.workload.key,
    mode: input.mode,
    pair: input.pair,
    order: input.order,
    reviews: REVIEWS,
    runMillis: finishedAt - startedAt,
    writer: {
      settled: relative.length,
      lost: REVIEWS - relative.length,
      storedAnalyses: stored,
      leftoverBacklog: backlog,
      completionsPerMinute: sustained.perMinute,
      steadyWindowMinutes: round(sustained.windowMinutes),
      settlementMillis: distribution(relative),
      serverSettledAt,
      transactionMillis: distribution(writerTransactions),
      failures: { ...rig.failures.counts },
      drain: { ...rig.totals },
    },
    lockWaits,
    reads: {
      page: describeReads(records, 'page'),
      detail: describeReads(records, 'detail'),
      readerTransactionMillis: distribution(readerTransactions),
      overlapping: overlappingReads(records),
      afterVisibleSettlement: tabEnds.reduce(
        (sum, end) =>
          sum +
          (end.visibleSettlementAt === null
            ? 0
            : pageReads.filter(
                (r) => r.tab === end.tab && r.startedAt >= (end.visibleSettlementAt ?? 0),
              ).length),
        0,
      ),
      tabs: tabEnds,
      unfinishedTabs: tabEnds.filter((end) => end.stoppedBy === 'deadline').length,
      /** Timer-on tabs that stopped reading before they saw the selected period settle. */
      stoppedBeforeSettlement:
        input.mode === 'off'
          ? 0
          : tabEnds.filter(
              (end) => end.stoppedBy !== 'deadline' && end.visibleSettlementAt === null,
            ).length,
    },
    telemetry: {
      page: describeTelemetry(taken.lines, 'ai.getGuestVoiceV2'),
      detail: describeTelemetry(taken.lines, 'ai.getGuestVoiceDetail'),
      alerts: taken.alerts,
    },
  }
  return run
}

type Run = Awaited<ReturnType<typeof runOnce>>

// --------------------------------------------------------------------- comparison

function compared(run: Run): ImportMeasures {
  return {
    completionsPerMinute: run.writer.completionsPerMinute || null,
    writerTransactionP95Ms: run.writer.transactionMillis.p95,
    settlementP95Ms: run.writer.settlementMillis.p95,
  }
}

const timeoutsOf = (run: Run) =>
  run.writer.failures.lockTimeouts +
  run.writer.failures.statementTimeouts +
  run.reads.page.timeouts +
  run.reads.detail.timeouts

type Pair = Readonly<{ off: Run; on: Run }>

const total = (runs: readonly Run[], pick: (reads: Run['reads']) => number) =>
  runs.reduce((sum, run) => sum + pick(run.reads), 0)

/**
 * The decision the design asks for. A statistic is inconclusive when the timer-off
 * control varies across pairs by more than its limit, a breach when the timer-on run is
 * worse than its paired control by more than the limit. One breach is repeated; a
 * repeated breach, an inconclusive control, a new timeout or lost work holds the timer.
 */
function compare(runs: readonly Run[]) {
  const complete: Pair[] = []
  for (const pair of new Set(runs.map((run) => run.pair))) {
    const off = runs.find((run) => run.pair === pair && run.mode === 'off')
    const on = runs.find((run) => run.pair === pair && run.mode === 'on')
    if (off !== undefined && on !== undefined) complete.push({ off, on })
  }
  const holds = {
    lostWork: runs.filter(
      (run) => run.writer.lost > 0 || run.writer.storedAnalyses !== run.reviews,
    ).length,
    unansweredPages: total(runs, ({ page }) => page.count - page.answered),
    unansweredDetails: total(runs, ({ detail }) => detail.count - detail.answered),
    missingLockSamples: runs.filter(
      (run) => !run.lockWaits.samples || run.lockWaits.sampleFailures > 0,
    ).length,
    newTimeouts: complete.filter((pair) => timeoutsOf(pair.on) > timeoutsOf(pair.off))
      .length,
    unfinishedTabs: total(runs, (reads) => reads.unfinishedTabs),
    stoppedBeforeSettlement: total(runs, (reads) => reads.stoppedBeforeSettlement),
    readsAfterVisibleSettlement: total(runs, (reads) => reads.afterVisibleSettlement),
    overlappingReads: total(runs, (reads) => reads.overlapping),
  }
  return compareGuestVoiceImports(
    complete.map(({ off, on }) => ({ off: compared(off), on: compared(on) })),
    PAIRS,
    holds,
  )
}

function writeReport(
  workload: Workload,
  runs: readonly Run[],
  comparison: unknown,
): void {
  const report = {
    benchmark: 'guest-voice-refresh',
    workload: {
      ...workload,
      reviews: REVIEWS,
      range: RANGE,
      recentShare: RECENT_SHARE,
      drawer: DRAWER_TARGET,
    },
    scale: SCALE,
    pairs: PAIRS,
    judged: JUDGED,
    tolerances: TOLERANCES,
    rig: {
      backgroundAnalysesPerMinute: AI_BACKGROUND_ANALYSES_PER_MINUTE,
      poolConnections: POOL_CONNECTIONS,
      latencySeed: LATENCY_SEED,
      lockSampleMillis: LOCK_SAMPLE_MILLIS,
    },
    order: runs.map((run) => `${run.order}:${run.pair}:${run.mode}`),
    at: new Date().toISOString(),
    runs,
    comparison,
  }
  // The directory and file names are this test's own constants, never input.
  mkdirSync(RESULTS_DIRECTORY, { recursive: true })
  writeFileSync(
    join(RESULTS_DIRECTORY, `guest-voice-refresh-${workload.key}.json`),
    JSON.stringify(report, null, 2),
  )
}

// ---------------------------------------------------------------------------- tests

let restoreControls: (() => Promise<void>) | undefined
let order = 0

beforeAll(async () => {
  getLogger().info({}, TELEMETRY_PROBE)
  if (telemetry.probes() !== 1)
    throw new Error('the app logger predates its telemetry tap')
  await clearRunData(RUN_PATTERN)
  restoreControls = (await openExecutionControls(getDb())).restore
})

afterAll(async () => {
  try {
    await clearRunData(RUN_PATTERN)
  } finally {
    await restoreControls?.()
  }
})

/** Per run, a full import at the background rate; a pair is two, plus seeding and grace. */
const RUN_BUDGET_MILLIS = IMPORT_TIMEOUT_MILLIS + 10 * MINUTE

describe('Guest Voice refresh: timer off and on against an import', () => {
  for (const workload of WORKLOADS) {
    it(
      `${workload.title}: paired imports, timer off and on`,
      async () => {
        const runs: Run[] = []
        for (let pair = 0; pair < PAIRS; pair += 1) {
          const modes: readonly Mode[] = pair % 2 === 0 ? ['off', 'on'] : ['on', 'off']
          for (const mode of modes) {
            order += 1
            try {
              runs.push(await runOnce({ workload, mode, pair, order }))
            } finally {
              await clearRunData(RUN_PATTERN)
            }
            writeReport(workload, runs, compare(runs))
          }
        }
        const comparison = compare(runs)
        writeReport(workload, runs, comparison)
        console.log(JSON.stringify({ workload: workload.key, comparison }, null, 2))

        for (const run of runs) {
          expect(run.writer.lost).toBe(0)
          expect(run.writer.storedAnalyses).toBe(run.reviews)
          expect(run.lockWaits.samples).toBeGreaterThan(0)
          expect(run.lockWaits.sampleFailures).toBe(0)
          expect(run.reads.page.answered).toBe(run.reads.page.count)
          expect(run.reads.detail.answered).toBe(run.reads.detail.count)
          if (run.mode === 'on' && workload.tabs.some((tab) => tab.drawer)) {
            expect(run.reads.detail.outcomes.ready).toBeGreaterThan(0)
          }
          expect(run.reads.unfinishedTabs).toBe(0)
          expect(run.reads.overlapping).toBe(0)
          expect(run.reads.afterVisibleSettlement).toBe(0)
          expect(run.reads.stoppedBeforeSettlement).toBe(0)
          // Every page read the server answered logged its own `request complete` line.
          expect(run.telemetry.page.lines).toBeGreaterThanOrEqual(run.reads.page.answered)
          expect(run.telemetry.detail.lines).toBeGreaterThanOrEqual(
            run.reads.detail.answered,
          )
        }
        if (JUDGED) expect(comparison.decision).toBe('pass')
      },
      PAIRS * 2 * RUN_BUDGET_MILLIS,
    )
  }
})
