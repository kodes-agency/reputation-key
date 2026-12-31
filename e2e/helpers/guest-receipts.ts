import type { Page } from '@playwright/test'
import { setTabVisibility } from './ai-v3-fixtures'
import { serverFnUrl } from './server-fn'

export const read = serverFnUrl(
  'src/contexts/guest/server/guest-scans.ts',
  'getPublicPortal',
)
export const guestActions = 'src/contexts/guest/server/public.ts'
export const submitNote = serverFnUrl(guestActions, 'submitPrivateFeedbackFn')

export async function holdPortalRead(page: Page, failures = 0) {
  await page.evaluate(
    ({ path, failures }) => {
      delete document.body.dataset.held
      const fetchPage = window.fetch.bind(window)
      let reads = 0
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (!url.includes(path)) return fetchPage(input, init)
        if (++reads <= failures) return Response.json({ result: {} })
        window.fetch = fetchPage
        const receipt = await fetchPage(input, init)
        const body = await receipt.text()
        document.body.dataset.held = 'yes'
        await new Promise<void>((resolve) =>
          window.addEventListener('release-read', () => resolve(), { once: true }),
        )
        return new Response(body, { headers: receipt.headers, status: receipt.status })
      }
    },
    { path: read, failures },
  )
}

export async function refuseFirstNote(page: Page, retired = false) {
  // Surface the tagged Error the server function adapter produces. A raw
  // JSON body from a gateway has no such tag and is an uncertain write.
  await page.evaluate(
    ({ path, retired }) => {
      const fetchPage = window.fetch.bind(window)
      let refused = false
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        const result = await fetchPage(input, init)
        if (refused || !url.includes(path)) return result
        refused = true
        if (retired)
          return new Response('Unknown server function', {
            status: 404,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        throw Object.assign(new Error('Too many requests'), {
          _tag: 'GuestResponseError',
          code: 'rate_limited',
          status: 429,
        })
      }
    },
    { path: submitNote, retired },
  )
}

export async function loseReceipt(page: Page, action: string, commit: boolean) {
  const path = serverFnUrl(guestActions, action)
  await page.evaluate(
    ({ path, commit }) => {
      const fetchPage = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (!url.includes(path)) return fetchPage(input, init)
        if (commit) await fetchPage(input, init)
        performance.mark('lost-guest-receipt')
        return Response.json({ status: 'error', code: 502 }, { status: 502 })
      }
    },
    { path, commit },
  )
  return () =>
    page.evaluate(() => performance.getEntriesByName('lost-guest-receipt').length)
}

export async function returnToTab(page: Page) {
  await setTabVisibility(page, 'hidden')
  const now = await page.evaluate(() => Date.now())
  await page.clock.setFixedTime(new Date(now + 6 * 60_000))
  await setTabVisibility(page, 'visible')
}
