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

/** A postal code inside a part: numbers (US zip, zip+4, most of Europe), UK "SW1A 1AA", Canada "K1A 0B1". */
const POSTAL_TOKEN =
  /(?:^|\s)(\d{5}-\d{4}|\d{4,6}|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}|[A-Z]\d[A-Z] ?\d[A-Z]\d)(?=\s|$)/i
/** A country at the end of an address that has no postal code to tell it apart. */
const COUNTRIES_DROPPED: ReadonlySet<string> = new Set(['usa', 'us', 'united states'])

type AreaPart = Readonly<{
  postal: string | null
  town: string
  /** The town is in this part ("75001 Paris", "Bath BA1 1AA"), so earlier parts are street lines. */
  holdsTown: boolean
}>

/**
 * What one part of the address says. A part with a postal code gives the code
 * and the letters left beside it as the town ("75001 Paris"). Any other part
 * with a digit is a street ("12 Harbor Rd"); so is the first part of several
 * when it holds a number, whatever the number ("1234 Main St").
 */
function readPart(part: string, isFirstOfMany: boolean): AreaPart {
  const found = isFirstOfMany ? null : POSTAL_TOKEN.exec(part)
  const postal = found?.[1] ?? null
  if (postal !== null) {
    const town = part.replace(postal, ' ')
    // "Oregon 97365" is a region after the town; "75001 Paris" and "Bath BA1 1AA" are the town.
    const regionStyle = /^\d/.test(postal) && part.trimEnd().endsWith(postal)
    return {
      postal,
      town,
      holdsTown: !regionStyle && normalizeSearch(town).trim().length >= MIN_AREA_LETTERS,
    }
  }
  return { postal: null, town: /\d/.test(part) ? '' : part, holdsTown: false }
}

/**
 * The town, region and postal code words in the address, normalised the way
 * searches are, without the street, without the country after a postal code and
 * without a region of two letters. Empty for no address.
 */
export function areaTermsFromAddress(
  address: string | null | undefined,
): readonly string[] {
  if (!address) return []
  const all = address
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  const read = all.map((part, index) => readPart(part, index === 0 && all.length > 1))
  const lastPostal = read.map((one) => one.postal !== null).lastIndexOf(true)
  const upToPostal = lastPostal >= 0 ? read.slice(0, lastPostal + 1) : read
  const kept = upToPostal
    .slice(
      Math.max(
        0,
        upToPostal.findIndex((one) => one.holdsTown),
      ),
    )
    .filter(
      (one, index, list) =>
        lastPostal >= 0 ||
        index < list.length - 1 ||
        !COUNTRIES_DROPPED.has(normalizeSearch(one.town).trim()),
    )
  const terms = new Set<string>()
  for (const one of kept.slice(-TRAILING_PARTS)) {
    const town = normalizeSearch(one.town).trim()
    if (town.length >= MIN_AREA_LETTERS) terms.add(town)
    const postal = one.postal === null ? '' : normalizeSearch(one.postal).trim()
    if (postal.length > MIN_AREA_LETTERS) terms.add(postal)
  }
  return [...terms]
}
