import type { Portal } from './types'
import type { PortalLookSources } from './portal-look'
import { portalError } from './errors'

const commonWords = new Set([
  'the',
  'and',
  'for',
  'your',
  'our',
  'with',
  'from',
  'del',
  'las',
  'los',
  'una',
  'con',
  'por',
  'para',
  'della',
  'dei',
  'gli',
  'una',
  'per',
  'con',
  'les',
  'des',
  'une',
  'avec',
  'pour',
  'sur',
  'der',
  'die',
  'das',
  'den',
  'dem',
  'und',
  'mit',
  'von',
  'für',
  'наш',
  'ваш',
  'със',
  'при',
  'или',
  'като',
])
const wordingKeys = [
  'wordmark',
  'title',
  'shortDescription',
  'heroAlt',
  'linktreeTitle',
  'label',
  'line',
  'headline',
  'subline',
] as const

export type PersonalPortalWordingField = (typeof wordingKeys)[number] | 'text'

/**
 * The Property's brand is public already, so only a wordmark the Portal wrote
 * itself is the Portal's wording. A value whose look follows the Property loses
 * its wordmark before the check.
 */
export function withoutInheritedBrand(
  value: unknown,
  identity: PortalLookSources['identity'],
): unknown {
  if (identity === 'portal' || !value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  const entries = Object.entries(record).map(([key, child]) =>
    (key === 'look' || key === 'brandProfile') && child && typeof child === 'object'
      ? [key, { ...child, wordmark: null }]
      : [key, child],
  )
  return Object.fromEntries(entries)
}

const wordsOf = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []

/** Review can point to the field without repeating a staff name or the offending text. */
export function personalPortalNameField(
  portal: Pick<Portal, 'kind' | 'name'>,
  value: unknown,
): PersonalPortalWordingField | null {
  if (portal.kind !== 'personal') return null
  const names = new Set(
    wordsOf(portal.name).filter((word) => word.length >= 3 && !commonWords.has(word)),
  )
  return (
    wordingIn(value).find(({ text }) => wordsOf(text).some((word) => names.has(word)))
      ?.field ?? null
  )
}

/** Names remain manager labels even when wording is entered by hand. */
export function assertPersonalPortalPublicText(
  portal: Pick<Portal, 'kind' | 'name'>,
  value: unknown,
): void {
  if (personalPortalNameField(portal, value))
    throw portalError(
      'personal_portal_name_private',
      'Remove the staff name from the customer wording before saving or publishing',
    )
}

function wordingIn(
  value: unknown,
): ReadonlyArray<{ field: PersonalPortalWordingField; text: string }> {
  if (typeof value === 'string') return [{ field: 'text', text: value }]
  if (Array.isArray(value)) return value.flatMap(wordingIn)
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, child]) => {
      const field = wordingKeys.find((candidate) => candidate === key)
      if (field) return allStrings(child).map((text) => ({ field, text }))
      return child && typeof child === 'object' ? wordingIn(child) : []
    })
  return []
}

function allStrings(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value]
  if (value && typeof value === 'object') return Object.values(value).flatMap(allStrings)
  return []
}
