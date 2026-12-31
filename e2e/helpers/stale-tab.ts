import type { Page } from '@playwright/test'
import { FRESH_VIEW_MS } from '../../src/shared/stale-tab/stale-tab'
import { expect } from './error-detection'
import { waitForHydration } from './interaction'

const OLD_RELEASE = 'a'.repeat(7)
/** The head stating the older release. Hydration adds the server's own beside it, later. */
export const OLD_RELEASE_TAG = `meta[name="repkey-release"][content="${OLD_RELEASE}"]`
export const RELEASE_HEADER = 'x-repkey-release'
const RELEASE_TAG = /<meta[^>]*name="repkey-release"[^>]*>/u

/**
 * What the tab's page states about its release: an older one than the server's, or
 * none at all.
 */
type TabRelease = 'older' | 'untagged'

/**
 * What the server answers a read from an older release with: HTTP 200, the refusal
 * inside. Recorded from the beta. An upgrade of Start that changes this wire format
 * fails here: send a real read with an old `x-repkey-release` and record it again.
 */
export const REFUSAL = String.raw`{"t":10,"i":0,"p":{"k":["result","error","context"],"v":[{"t":2,"s":1},{"t":25,"i":1,"s":{"v":{"t":10,"i":2,"p":{"k":["name","message","code","status"],"v":[{"t":1,"s":"StaleClient"},{"t":1,"s":"Reputation Key was updated while this page was open. Reload to continue."},{"t":1,"s":"stale_client"},{"t":0,"s":409}]},"o":0}},"c":"$TSR/t/repkey:server-function-error"},{"t":10,"i":3,"p":{"k":[],"v":[]},"o":0}]},"o":0}`

/**
 * Open a page as a tab on an older release, and hand back the deploy. Until it
 * lands the release header is taken off every call, so a stack that does have a
 * release of its own does not refuse the tab early.
 *
 * An untagged tab states no release, so the server cannot tell its reads by a
 * header: after the deploy every read it makes is refused, until the next page
 * load replaces it.
 */
export async function openOnOlderRelease(
  page: Page,
  path: string,
  release: TabRelease = 'older',
) {
  let deployed = false
  let reloaded = false
  let refusals = 0
  let guestVoiceRefusals = 0
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    if (deployed) {
      reloaded = true
      return route.fallback()
    }
    const response = await route.fetch()
    const html = await response.text()
    const body =
      release === 'older'
        ? html.replace(/(name="repkey-release" content=")[^"]*/u, `$1${OLD_RELEASE}`)
        : html.replace(RELEASE_TAG, '')
    return route.fulfill({ response, body })
  })
  await page.route('**/_serverFn/**', async (route) => {
    const request = route.request()
    const headers = request.headers()
    const fromTab =
      release === 'older' ? headers[RELEASE_HEADER] === OLD_RELEASE : !reloaded
    if (!fromTab) return route.fallback()
    if (deployed && request.method() === 'GET') {
      refusals += 1
      if (request.url().includes('coverage-v1')) guestVoiceRefusals += 1
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'x-tss-serialized': 'true' },
        body: REFUSAL,
      })
    }
    return route.fallback({
      headers: Object.fromEntries(
        Object.entries(headers).filter(([name]) => name !== RELEASE_HEADER),
      ),
    })
  })
  await page.goto(path)
  await waitForHydration(page)
  // The tab starts watching the person once React has taken the page over.
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('main') ?? {}).some((key) =>
      key.startsWith('__reactFiber'),
    ),
  )
  if (release === 'older') await expect(page.locator(OLD_RELEASE_TAG)).toHaveCount(1)
  // The one wait that is not a condition: a read refused sooner after the page
  // opened reloads it for that reason alone, and proves nothing about what comes next.
  await page.waitForTimeout(FRESH_VIEW_MS)
  return {
    deploy: () => void (deployed = true),
    refusals: () => refusals,
    guestVoiceRefusals: () => guestVoiceRefusals,
    reloaded: () => reloaded,
  }
}

/**
 * Go to another tab and back: the browser says so, and the page's reads run again.
 * A read still inside its stale time does not, but the bell's always does (its
 * `staleTime` is 0), so there is a read to refuse however briefly the tab was away.
 */
export async function comeBack(page: Page) {
  await page.evaluate(() => {
    const becomes = (visibilityState: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: visibilityState,
      })
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    }
    becomes('hidden')
    becomes('visible')
  })
}
