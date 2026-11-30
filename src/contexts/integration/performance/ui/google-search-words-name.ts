// Does a search seem to use the Property's name? A guess made in the browser:
// the page words it as "don't seem to", never as a fact. Lowercase, no accents,
// no punctuation; common words (hotel, inn, restaurant...) are set aside only
// when something else of the name is left to look for.

const COMMON_WORDS: ReadonlySet<string> = new Set([
  'the',
  'a',
  'an',
  'and',
  'of',
  'at',
  'by',
  'in',
  'on',
  'hotel',
  'hotels',
  'inn',
  'inns',
  'motel',
  'hostel',
  'lodge',
  'resort',
  'resorts',
  'restaurant',
  'bar',
  'cafe',
  'bistro',
  'suites',
  'suite',
  'apartments',
  'apartment',
  'guesthouse',
  'house',
  'bnb',
  'spa',
])

/** Names with this many identifying words may miss one of them and still match. */
const LONG_NAME_WORDS = 3

const tokensOf = (text: string): readonly string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((token) => token.length > 0)

/** The words of the name that identify it: the name without common words, unless that leaves nothing. */
function identifyingWords(name: string): readonly string[] {
  const all = tokensOf(name)
  const rest = all.filter((token) => !COMMON_WORDS.has(token))
  return rest.length > 0 ? rest : all.filter((token) => token !== 'the')
}

/**
 * A matcher for one Property name. A search matches when it holds every
 * identifying word of the name (a name of three or more may miss one), or the
 * name run together ("grandplaza"). A name with nothing to look for matches
 * nothing.
 */
export function createPropertyNameMatcher(name: string): (keyword: string) => boolean {
  const words = identifyingWords(name)
  if (words.length === 0) return () => false
  const needed = words.length >= LONG_NAME_WORDS ? words.length - 1 : words.length
  const runTogether = words.join('')

  return (keyword) => {
    const found = tokensOf(keyword)
    const foundSet = new Set(found)
    const present = words.filter((word) => foundSet.has(word)).length
    if (present >= needed) return true
    return words.length > 1 && found.join('').includes(runTogether)
  }
}
