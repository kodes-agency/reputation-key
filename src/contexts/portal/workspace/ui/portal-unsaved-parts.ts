// What the leave prompt names when something could not be saved: each autosave
// or explicit-save key, in the words of the field it belongs to ("this portal's
// welcome line in Bulgarian"), so the person knows what they would lose. A key
// with no name here is left out of the list rather than shown raw. And the one
// navigation that loses nothing, which the prompt lets through without asking.

import { GUEST_LOCALE_METADATA, isGuestLocale } from '#/shared/domain/guest-locale'
import type { PortalDraftAttention } from '#/contexts/portal/editor/ui/portal-draft-autosave'
import { DEFAULT_PORTAL_EDITOR_SECTION } from '#/contexts/portal/editor/ui/portal-editor-sections'
import { normalizePortalWorkspaceSearch } from './portal-detail-rules'

const FIXED: Readonly<Record<string, string>> = {
  welcome: 'the portal’s name',
  rating: 'the private rating setting',
  'private-note': 'the private note setting',
  'linktree-title': 'the customer links title',
  languages: 'the languages',
  'responsible-managers': 'the responsible managers',
  look: 'the property look',
  locales: 'the property’s languages',
  'photo-focal': 'the photo’s focus point',
  'portal-look-layout': 'this portal’s layout',
  'portal-look-question': 'this portal’s rating question',
  'portal-look-colours': 'this portal’s colors',
  'portal-look-wordmark': 'this portal’s short name',
  'portal-photo-focal': 'this portal’s photo focus point',
}

const IN_A_LANGUAGE: ReadonlyArray<readonly [prefix: string, name: string]> = [
  ['override-', 'this portal’s welcome line and link preview'],
  ['content-', 'the property wording'],
]

function languageName(code: string): string | null {
  return isGuestLocale(code) ? GUEST_LOCALE_METADATA[code].englishName : null
}

/** The words for one key, or null when the key names nothing a person would recognise. */
export function unsavedPartName(key: string): string | null {
  const fixed = FIXED[key]
  if (fixed !== undefined) return fixed
  if (key.startsWith('link-texts:')) return 'a customer link’s words'
  for (const [prefix, name] of IN_A_LANGUAGE) {
    if (!key.startsWith(prefix)) continue
    const language = languageName(key.slice(prefix.length))
    return language === null ? name : `${name} in ${language}`
  }
  return null
}

/** "a, b and c", each name once, in the order they came. */
function joinNames(names: ReadonlyArray<string>): string {
  const unique = [...new Set(names)]
  if (unique.length <= 1) return unique[0] ?? ''
  return `${unique.slice(0, -1).join(', ')} and ${unique.at(-1)}`
}

export type UnsavedSummary = Readonly<{
  /** "Not saved: the portal’s name." — null when no key could be named. */
  line: string | null
  /** Every cause is a write that failed: trying again may save it all. */
  retryable: boolean
}>

/** What the leave prompt says about what needs the person, and whether a retry could save it. */
export function describeUnsaved(attention: PortalDraftAttention): UnsavedSummary {
  const keys = [...attention.failed, ...attention.invalid, ...attention.explicit]
  const names = keys.map(unsavedPartName).filter((name) => name !== null)
  const joined = joinNames(names)
  return {
    line: joined === '' ? null : `Not saved: ${joined}.`,
    retryable:
      attention.failed.length > 0 &&
      attention.invalid.length === 0 &&
      attention.explicit.length === 0,
  }
}

type Address = Readonly<{ pathname: string; search: unknown }>

/**
 * Whether a navigation leaves the form on the page with what was typed in it, so there
 * is nothing to ask: from a portal's bare Page tab to the section that address already
 * shows. A phone turned upright has that form under the list of sections, and the
 * section's row is the way back to it. Not the other way round: on a phone the list
 * takes the form away.
 */
export function keepsTheOpenForm(from: Address, to: Address): boolean {
  if (from.pathname !== to.pathname) return false
  const left = normalizePortalWorkspaceSearch(from.search)
  return (
    left.tab === 'page' &&
    left.section === undefined &&
    normalizePortalWorkspaceSearch(to.search).section === DEFAULT_PORTAL_EDITOR_SECTION
  )
}
