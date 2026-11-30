// A property's Google performance read is cancelled whenever its section leaves
// the screen or the page is hidden (`clearQueryKey` in use-google-performance.ts
// removes the query, which aborts the request in flight). The browser answers an
// abort by rejecting the pending call with an `AbortError`, and that rejection
// must have a handler: an unhandled one reaches error monitoring as an issue for
// what is a normal navigation (Sentry JAVASCRIPT-TANSTACKSTART-REACT-Y). An
// AbortError that still reaches the window unhandled is dropped by error
// monitoring (browser-error-event.ts).
//
// The unit project has no DOM, so the hook is mounted on React DOM's real
// reconciler over a stand-in document that has only what the hook touches: an
// event target for `visibilitychange` and `pagehide`, and a container that
// draws nothing. The server function stands in for the browser's `fetch`: it
// rejects with the signal's reason when it is aborted, which is what Chrome does.

import { act, createElement, useEffect } from 'react'
import {
  QueryClient,
  QueryClientProvider,
  environmentManager,
} from '@tanstack/react-query'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import {
  GOOGLE_PERFORMANCE_DEBOUNCE_MS,
  type GooglePerformanceServerFns,
} from './use-google-performance'

vi.mock('@tanstack/react-start', () => ({
  // Without the router: the real one only adds redirect handling around the call.
  useServerFn:
    <A extends unknown[], R>(serverFn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      serverFn(...args),
}))

class FakeEventTarget {
  private readonly listeners = new Map<string, Set<EventListener>>()

  addEventListener(type: string, listener: EventListener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener))
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener(new Event(type))
  }
}

const IDLE = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 25))

type ServerCall = Readonly<{ signal: AbortSignal }>

/** A read the browser has sent and the server has not answered. */
function pendingServerFn(rejectWith: (signal: AbortSignal) => unknown) {
  const calls: ServerCall[] = []
  const fn = vi.fn(({ signal }: { signal: AbortSignal }) => {
    calls.push({ signal })
    return new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(rejectWith(signal)))
    })
  })
  return { calls, fn }
}

describe('use-google-performance cancellation', () => {
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => unhandled.push(reason)
  let page: FakeEventTarget & { visibilityState: string }
  let root: { render(node: unknown): void; unmount(): void } | undefined
  let useGooglePerformance: typeof import('./use-google-performance').useGooglePerformance
  let createRoot: typeof import('react-dom/client').createRoot

  beforeAll(async () => {
    page = Object.assign(new FakeEventTarget(), { visibilityState: 'visible' })
    const view = Object.assign(new FakeEventTarget(), {
      document: page,
      setTimeout,
      clearTimeout,
      HTMLIFrameElement: class {},
    })
    Object.assign(page, { defaultView: view, activeElement: null })
    vi.stubGlobal('window', view)
    vi.stubGlobal('document', page)
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true
    environmentManager.setIsServer(() => false)
    ;({ createRoot } = await import('react-dom/client'))
    ;({ useGooglePerformance } = await import('./use-google-performance'))
  })

  afterAll(() => {
    vi.unstubAllGlobals()
    environmentManager.setIsServer(() => typeof window === 'undefined')
  })

  beforeEach(() => {
    unhandled.length = 0
    page.visibilityState = 'visible'
    process.on('unhandledRejection', onUnhandled)
  })

  afterEach(() => {
    process.off('unhandledRejection', onUnhandled)
    latest = undefined
  })

  type Latest = ReturnType<typeof import('./use-google-performance').useGooglePerformance>
  let latest: Latest | undefined
  let client: QueryClient
  let selection: { period: string; compare: string } = {
    period: '28d',
    compare: 'previous',
  }

  async function mount(serverFns: GooglePerformanceServerFns): Promise<void> {
    selection = { period: '28d', compare: 'previous' }
    client = new QueryClient({
      defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
    })
    const Section = () => {
      const value = useGooglePerformance({
        propertyId: 'property-1',
        period: selection.period as never,
        compare: selection.compare as never,
        serverFns,
      })
      useEffect(() => {
        latest = value
      })
      return null
    }
    renderTree = () =>
      createElement(QueryClientProvider, { client }, createElement(Section))
    const container = Object.assign(new FakeEventTarget(), {
      nodeType: 1,
      nodeName: 'DIV',
      tagName: 'DIV',
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      ownerDocument: page,
    })
    root = createRoot(container as unknown as Element)
    await act(async () => {
      root!.render(renderTree())
    })
    await IDLE()
  }

  let renderTree: () => ReturnType<typeof createElement>
  async function choose(next: { period: string; compare: string }): Promise<void> {
    selection = next
    await act(async () => {
      root!.render(renderTree())
    })
  }

  const serverFns = (getPerformance: unknown): GooglePerformanceServerFns =>
    ({
      getPerformance,
      renewLease: vi.fn(),
    }) as unknown as GooglePerformanceServerFns

  it.each([
    [
      'an abort that rejects the call with the signal reason',
      (signal: AbortSignal) => signal.reason,
    ],
    [
      'an abort that rejects the call with the browser own AbortError',
      () => new DOMException('The user aborted a request.', 'AbortError'),
    ],
  ])(
    'leaves no unhandled rejection when the section unmounts mid-read: %s',
    async (_label, rejectWith) => {
      const pending = pendingServerFn(rejectWith)
      await mount(serverFns(pending.fn))
      expect(pending.calls).toHaveLength(1)
      expect(pending.calls[0]!.signal.aborted).toBe(false)

      await act(async () => {
        root!.unmount()
      })
      await IDLE()

      expect(pending.calls[0]!.signal.aborted).toBe(true)
      expect(unhandled).toEqual([])
    },
  )

  it('leaves no unhandled rejection when the section unmounts mid-renewal of its lease', async () => {
    const inAnHour = new Date(Date.now() + 3_600_000).toISOString()
    // Renewed every 40 ms here instead of the production 10 s, so the test waits
    // for the real interval rather than faking time under React's scheduler.
    const lease = {
      leaseRef: 'lease-1',
      expiresAt: inAnHour,
      ttlSeconds: 60,
      renewAfterMs: 40,
    }
    const ready = {
      status: 'ready',
      data: {
        period: { key: '28d', compare: 'previous' },
        retrievedAt: new Date().toISOString(),
        contentExpiresAt: inAnHour,
        authorizationLease: lease,
      },
    }
    const renewal = pendingServerFn((signal) => signal.reason)
    await mount({
      getPerformance: vi.fn(async () => ready),
      renewLease: renewal.fn,
    } as unknown as GooglePerformanceServerFns)
    await vi.waitFor(() => expect(renewal.calls).toHaveLength(1), { timeout: 2_000 })

    await act(async () => {
      root!.unmount()
    })
    await IDLE()

    expect(renewal.calls[0]!.signal.aborted).toBe(true)
    expect(unhandled).toEqual([])
  })

  it('leaves no unhandled rejection when the page is hidden mid-read', async () => {
    const pending = pendingServerFn((signal) => signal.reason)
    await mount(serverFns(pending.fn))
    expect(pending.calls).toHaveLength(1)

    await act(async () => {
      page.visibilityState = 'hidden'
      page.dispatch('visibilitychange')
    })
    await IDLE()

    expect(pending.calls[0]!.signal.aborted).toBe(true)
    expect(unhandled).toEqual([])

    await act(async () => {
      root!.unmount()
    })
    await IDLE()
    expect(unhandled).toEqual([])
  })

  describe('choosing another period', () => {
    const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString()
    const report = (period: string) => ({
      period: { key: period, compare: 'previous' },
      retrievedAt: new Date().toISOString(),
      contentExpiresAt: inAnHour(),
      authorizationLease: {
        leaseRef: `lease-${period}`,
        expiresAt: inAnHour(),
        ttlSeconds: 60,
        renewAfterMs: 60_000,
      },
    })
    const lease = (data: { authorizationLease: unknown }) => ({
      ok: true,
      lease: data.authorizationLease,
    })

    it('drops the report for good when a pick answers unavailable, so a later pick does not bring it back', async () => {
      const getPerformance = vi.fn(async ({ data }: { data: { period: string } }) => {
        if (data.period === '28d') return { status: 'ready', data: report('28d') }
        if (data.period === '7d') return { status: 'unavailable', reason: 'disconnected' }
        return new Promise<never>(() => undefined)
      })
      await mount({
        getPerformance,
        renewLease: vi.fn(async () => lease(report('28d'))),
      } as unknown as GooglePerformanceServerFns)
      await vi.waitFor(() => expect(latest?.report?.period.key).toBe('28d'))

      await choose({ period: '7d', compare: 'previous' })
      await vi.waitFor(() => expect(latest?.unavailable).not.toBeNull(), {
        timeout: 2_000,
      })
      expect(latest?.report).toBeNull()

      await choose({ period: '91d', compare: 'previous' })
      await vi.waitFor(() => expect(getPerformance).toHaveBeenCalledTimes(3), {
        timeout: 2_000,
      })
      expect(latest?.report).toBeNull()
    })

    it('keeps the report on screen while the next one loads, then replaces it', async () => {
      let releaseSecond: () => void = () => undefined
      const getPerformance = vi.fn(async ({ data }: { data: { period: string } }) => {
        if (data.period === '28d') return { status: 'ready', data: report('28d') }
        await new Promise<void>((resolve) => {
          releaseSecond = resolve
        })
        return { status: 'ready', data: report(data.period) }
      })
      await mount({
        getPerformance,
        renewLease: vi.fn(async () => lease(report('28d'))),
      } as unknown as GooglePerformanceServerFns)
      await vi.waitFor(() => expect(latest?.report?.period.key).toBe('28d'))
      expect(latest?.pending).toBeNull()

      await choose({ period: '7d', compare: 'previous' })
      await vi.waitFor(() => expect(getPerformance).toHaveBeenCalledTimes(2), {
        timeout: 2_000,
      })
      expect(latest?.report?.period.key).toBe('28d')
      expect(latest?.pending).toEqual({ period: '7d', compare: 'previous' })

      await act(async () => releaseSecond())
      await vi.waitFor(() => expect(latest?.report?.period.key).toBe('7d'))
      expect(latest?.pending).toBeNull()
    })

    it('asks Google once for two picks made inside the debounce, and aborts the read it replaces', async () => {
      const signals: AbortSignal[] = []
      const getPerformance = vi.fn(
        async ({ data, signal }: { data: { period: string }; signal: AbortSignal }) => {
          signals.push(signal)
          if (data.period === '28d') return { status: 'ready', data: report('28d') }
          return new Promise<never>(() => undefined)
        },
      )
      await mount({
        getPerformance,
        renewLease: vi.fn(async () => lease(report('28d'))),
      } as unknown as GooglePerformanceServerFns)
      await vi.waitFor(() => expect(latest?.report?.period.key).toBe('28d'))

      await choose({ period: '7d', compare: 'previous' })
      await choose({ period: '91d', compare: 'previous' })
      await vi.waitFor(() => expect(getPerformance).toHaveBeenCalledTimes(2), {
        timeout: 2_000,
      })
      expect(getPerformance.mock.calls.map(([call]) => call.data.period)).toEqual([
        '28d',
        '91d',
      ])

      await choose({ period: '175d', compare: 'previous' })
      await vi.waitFor(() => expect(getPerformance).toHaveBeenCalledTimes(3), {
        timeout: 2_000,
      })
      expect(signals[1]!.aborted).toBe(true)
      expect(unhandled).toEqual([])
    })

    it('does not read Google again when the pick settles back on the report already on screen', async () => {
      const getPerformance = vi.fn(async ({ data }: { data: { period: string } }) => {
        if (data.period === '28d') return { status: 'ready', data: report('28d') }
        return new Promise<never>(() => undefined)
      })
      await mount({
        getPerformance,
        renewLease: vi.fn(async () => lease(report('28d'))),
      } as unknown as GooglePerformanceServerFns)
      await vi.waitFor(() => expect(latest?.report?.period.key).toBe('28d'))

      await choose({ period: '7d', compare: 'previous' })
      await vi.waitFor(() => expect(getPerformance).toHaveBeenCalledTimes(2), {
        timeout: 2_000,
      })
      expect(latest?.pending).toEqual({ period: '7d', compare: 'previous' })

      // "Stop waiting": the pick goes back to what is on screen.
      await choose({ period: '28d', compare: 'previous' })
      await vi.waitFor(() => expect(latest?.pending).toBeNull(), { timeout: 2_000 })
      // Past the debounce, so the pick has settled and a read would have started.
      await act(async () => {
        await new Promise((resolve) =>
          setTimeout(resolve, GOOGLE_PERFORMANCE_DEBOUNCE_MS + 200),
        )
      })

      expect(getPerformance).toHaveBeenCalledTimes(2)
      expect(latest?.report?.period.key).toBe('28d')
      expect(latest?.isPending).toBe(false)
    })

    it('clears the report on screen when its lease is refused', async () => {
      const getPerformance = vi.fn(async ({ data }: { data: { period: string } }) =>
        data.period === '28d'
          ? {
              status: 'ready',
              data: {
                ...report('28d'),
                authorizationLease: {
                  ...report('28d').authorizationLease,
                  renewAfterMs: 40,
                },
              },
            }
          : new Promise<never>(() => undefined),
      )
      let renewals = 0
      await mount({
        getPerformance,
        renewLease: vi.fn(async () =>
          ++renewals > 0 ? { ok: false } : lease(report('28d')),
        ),
      } as unknown as GooglePerformanceServerFns)
      await vi.waitFor(() => expect(latest?.report).toBeNull(), { timeout: 2_000 })
      expect(latest?.authorizationLost).toBe(true)
    })
  })
})
