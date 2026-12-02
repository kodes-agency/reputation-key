// The words that name a Property's area, for the "Your area" group of search
// words. The import keeps the address as one joined string
// ("12 Harbor Rd, Port Ellis, ME, 04107": street lines, then town, region and
// postal code, each only when Google sent it), so the area is read back from
// its end. A guess from the Property's own address, made in the browser; no new
// Google call.
import { normalizeSearch } from './google-search-words-vocabulary'

/** How many parts at the end of the address can be town, region and postal code. */
const TRAILING_PARTS = 3
/** A region of two letters ("ME", "OR", "IN") is also an everyday word, so it names no area. */
const MIN_AREA_LETTERS = 3

/** Postal codes: numbers only (US zip, most of Europe), a zip+4, UK "SW1A 1AA", Canada "K1A 0B1". */
const POSTAL_FORMS: readonly RegExp[] = [
  /^\d{4,6}$/,
  /^\d{5}-\d{4}$/,
  /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i,
  /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i,
]

const isPostal = (text: string): boolean => POSTAL_FORMS.some((form) => form.test(text))

/** The postal code a part holds, alone ("04107") or after a region ("ME 04107"). */
function postalOf(part: string): string | null {
  const bare = part.trim()
  if (isPostal(bare)) return bare
  const [region, rest, ...more] = bare.split(' ')
  return more.length === 0 && region?.length === 2 && rest !== undefined && isPostal(rest)
    ? rest
    : null
}

/**
 * The town, region and postal code words in the address, normalised the way
 * searches are, without the street (a part with a digit that is not a postal
 * code) and without a region of two letters. Empty for no address.
 */
export function areaTermsFromAddress(
  address: string | null | undefined,
): readonly string[] {
  if (!address) return []
  const parts = address
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .slice(-TRAILING_PARTS)
  const terms = new Set<string>()
  for (const part of parts) {
    const postal = postalOf(part)
    const text = postal ?? (/\d/.test(part) ? '' : part)
    const term = normalizeSearch(text).trim()
    if (term.length >= (postal ? MIN_AREA_LETTERS + 1 : MIN_AREA_LETTERS)) terms.add(term)
  }
  return [...terms]
}
