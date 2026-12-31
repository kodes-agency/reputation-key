// The browser side of the List-Unsubscribe URL.
//
// A mail client without one-click support, or a person who copies the header
// URL, opens `/api/notifications/unsubscribe?token=…` with a GET — and so do
// link scanners, which is why a GET never unsubscribes. It only offers a form
// that POSTs back to the same URL marked `source=page`, so the answer is a page
// the person can read rather than RFC 8058's empty 204 (a browser shows a 204
// as nothing happening).
//
// The page never checks the token and reads nothing: it is the same for every
// token, so it cannot tell anyone whether a link is valid or its rows retained.

import { ONE_CLICK_UNSUBSCRIBE_PATH } from '../email/one-click-unsubscribe-token.server'

/** What an unsubscribe POST came to, whichever way it was sent. */
export type OneClickOutcome = 'accepted' | 'invalid_request' | 'disabled' | 'failed'

const PAGE_SOURCE_PARAM = 'source'
const PAGE_SOURCE = 'page'

/** The page every notification email's footer links to (`PREFERENCES_PATH`). */
const PREFERENCES_PATH = '/settings/notifications'

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  // The token rides in this page's URL; it must not follow any link out.
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
} as const

type PageContent = Readonly<{
  heading: string
  message: string
  /** Label of the button that POSTs the one-click form; no form when absent. */
  confirm?: string
}>

const LANDING: PageContent = {
  heading: 'Unsubscribe from these emails?',
  message:
    'You will stop getting email for the notifications this message was about. ' +
    'They stay in Reputation Key, and account notices are not affected.',
  confirm: 'Unsubscribe',
}

const OUTCOME_PAGES: Readonly<
  Record<OneClickOutcome, Readonly<{ status: number; content: PageContent }>>
> = {
  // Identical for a stale token, like the 204 it stands in for.
  accepted: {
    status: 200,
    content: {
      heading: 'Unsubscribe request received',
      message:
        'Unless this link has expired, email for these notifications is now off. ' +
        'You can change that at any time in your notification preferences.',
    },
  },
  invalid_request: {
    status: 400,
    content: {
      heading: 'This request could not be read',
      message:
        'Open the link from the email again, or turn these emails off in your ' +
        'notification preferences.',
    },
  },
  disabled: {
    status: 503,
    content: {
      heading: 'Unsubscribe links are unavailable',
      message: 'You can turn these emails off in your notification preferences.',
    },
  },
  failed: {
    status: 500,
    content: {
      heading: 'Your preferences were not changed',
      message: 'Something went wrong on our side. Please try again.',
      confirm: 'Try again',
    },
  },
}

// Self-contained browser document. No scripts, remote fonts or image requests
// from a page whose address contains a private unsubscribe token.
const PAGE_CSS = `
:root {
  color-scheme: light dark;
  --page:#f8f7f2; --surface:white; --border:#e4e6e1; --ink:#182827;
  --soft:#5e6967; --primary:#123f3d; --on-primary:white; --link:#10655e;
  --mint:#eaf3ee; --warning:#854d0e; --cream:#fef3df;
}
@media (prefers-color-scheme:dark) {
  :root {
    --page:#242d2a; --surface:#15201f; --border:#30413d; --ink:#eff5f2;
    --soft:#acbfba; --primary:#9cdccb; --on-primary:#123f3d; --link:#86d9c6;
    --mint:#1f3633; --warning:#f5c46e; --cream:#362d20;
  }
}
* { box-sizing:border-box; }
body {
  margin:0; min-height:100vh; display:grid; place-items:center; padding:16px;
  background:var(--page); color:var(--ink);
  font:16px/1.5 'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
}
main {
  width:100%; max-width:540px; padding:40px;
  background:var(--surface); border:1px solid var(--border); border-radius:20px;
}
.wordmark { display:flex; gap:9px; align-items:center; height:36px; margin:0 0 36px; font-weight:700; color:var(--primary); }
.icon { display:grid; place-items:center; width:48px; height:48px; margin-bottom:16px; border-radius:12px; background:var(--mint); color:var(--link); }
.caution { color:var(--warning); background:var(--cream); }
h1 { margin:0 0 12px; font-size:24px; line-height:1.33; letter-spacing:-0.03em; }
.message { margin:0; color:var(--soft); }
form { margin:24px 0 0; }
button {
  font:inherit; font-size:14px; font-weight:600; min-width:152px; min-height:44px;
  padding:10px 20px; border:0; border-radius:8px; cursor:pointer;
  background:var(--primary); color:var(--on-primary);
}
button:hover { filter:brightness(1.12); }
button:active { filter:brightness(0.94); }
.secondary { margin:26px 0 0; padding-top:10px; border-top:1px solid var(--border); }
a { display:inline-flex; gap:8px; align-items:center; min-height:44px; font-size:14px; font-weight:600; color:var(--link); text-decoration:none; }
a:hover { text-decoration:underline; text-underline-offset:3px; }
button:focus-visible, a:focus-visible { outline:2px solid var(--link); outline-offset:3px; }
@media (max-width:560px) {
  main { padding:24px; border-radius:16px; }
  .wordmark { margin-bottom:28px; }
  h1 { line-height:1.25; }
  button { width:100%; }
}
`

const BRAND_MARK = `<svg aria-hidden="true" width="25" height="25" viewBox="0 0 25 25">
<rect width="25" height="25" rx="5.75" fill="#123f3d"/>
<rect x="5.3125" y="5.3125" width="14.375" height="14.375" rx="3.4375" fill="none" stroke="#fff9ef" stroke-width="1.5625"/>
<path d="M11.406 12.5h2.188v5.156h-2.188z" fill="#d9b673"/><circle cx="12.5" cy="11.25" r="2.8125" fill="#d9b673"/>
</svg>`

const ICONS: Record<OneClickOutcome | 'confirm', string> = {
  confirm:
    '<path d="M22 15V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8M2 7l10 6 10-6M16 20h6"/>',
  accepted: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
  invalid_request:
    '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 7 10 6 10-6"/>',
  disabled: '<path d="M10 7H7a5 5 0 0 0 0 10h3m4 0h3a5 5 0 0 0 0-10h-3M8 12h8"/>',
  failed: '<circle cx="12" cy="12" r="10"/><path d="M12 7v6m0 4h.01"/>',
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]!)

/** The same token, back to the same endpoint, marked as the page's own form. */
function confirmAction(request: Request): string {
  const token = new URL(request.url).searchParams.get('token') ?? ''
  const search = new URLSearchParams({ token, [PAGE_SOURCE_PARAM]: PAGE_SOURCE })
  return `${ONE_CLICK_UNSUBSCRIBE_PATH}?${search.toString()}`
}

function renderPage(
  content: PageContent,
  action: string,
  outcome: OneClickOutcome | 'confirm' = 'confirm',
): string {
  const caution = outcome !== 'confirm' && outcome !== 'accepted'
  const form =
    content.confirm === undefined
      ? ''
      : `<form method="post" action="${escapeHtml(action)}">` +
        '<input type="hidden" name="List-Unsubscribe" value="One-Click">' +
        `<button type="submit">${escapeHtml(content.confirm)}</button></form>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(content.heading)} · Reputation Key</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<main>
<p class="wordmark">${BRAND_MARK}Reputation Key</p>
<div aria-hidden="true" class="icon${caution ? ' caution' : ''}">
<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[outcome]}</svg>
</div>
<h1>${escapeHtml(content.heading)}</h1>
<p class="message">${escapeHtml(content.message)}</p>
${form}
<p class="secondary"><a href="${PREFERENCES_PATH}">Manage notification preferences<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" stroke-width="1.17" stroke-linecap="round" stroke-linejoin="round"><path d="M3.3 8h9.4M8 3.3 12.7 8 8 12.7"/></svg></a></p>
</main>
</body>
</html>`
}

/** True for a POST from the landing page's form, which a browser submits. */
export function isLandingPageConfirmation(request: Request): boolean {
  return new URL(request.url).searchParams.get(PAGE_SOURCE_PARAM) === PAGE_SOURCE
}

/** GET: offer the confirm form. Never unsubscribes; never reads the token. */
export function unsubscribeLandingPage(request: Request): Response {
  return new Response(renderPage(LANDING, confirmAction(request)), {
    status: 200,
    headers: PAGE_HEADERS,
  })
}

/** The page a browser sees after submitting the landing page's form. */
export function unsubscribeOutcomePage(
  outcome: OneClickOutcome,
  request: Request,
): Response {
  const page = OUTCOME_PAGES[outcome]
  return new Response(renderPage(page.content, confirmAction(request), outcome), {
    status: page.status,
    headers: PAGE_HEADERS,
  })
}
