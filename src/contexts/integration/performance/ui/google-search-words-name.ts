// Does a search seem to use the Property's name? A guess made in the browser:
// the page words it as "seem to", never as a fact. Lowercase, no accents, no
// punctuation; common words (hotel, inn, restaurant...) are set aside only when
// something else of the name is left to look for. Small typos are forgiven, but
// only where a short word could not become another word by mistake.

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
/** Two neighbouring letters swapped ("veiw"): forgiven on words of this many letters or more. */
const SWAP_MIN_LETTERS = 4
/**
 * One letter added, dropped or changed ("harbour"): forgiven only on words of
 * this many letters or more, so "wren" never matches "when".
 */
const EDIT_MIN_LETTERS = 6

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

/** True when `a` is `b` with two neighbouring letters swapped. */
function isSwap(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  const at: number[] = []
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) at.push(index)
  }
  const [first, second] = at
  return (
    at.length === 2 &&
    first !== undefined &&
    second === first + 1 &&
    a[first] === b[second] &&
    a[second] === b[first]
  )
}

/** True when `a` and `b` are one inserted, dropped or changed letter apart. */
function isOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  let start = 0
  while (start < short.length && short[start] === long[start]) start += 1
  if (a.length === b.length) return short.slice(start + 1) === long.slice(start + 1)
  return short.slice(start) === long.slice(start + 1)
}

/** The same word, or a typo of it the rules above allow. */
function sameWord(word: string, found: string): boolean {
  if (word === found) return true
  const shortest = Math.min(word.length, found.length)
  if (shortest >= SWAP_MIN_LETTERS && isSwap(word, found)) return true
  return shortest >= EDIT_MIN_LETTERS && isOneEdit(word, found)
}

/**
 * The words of the name that identify it: the name without common words, unless
 * that leaves nothing. Single letters are set aside too: the "B"s of "B&B" are
 * not words anyone searches for.
 */
function identifyingWords(name: string): readonly string[] {
  const all = tokensOf(name).filter((token) => token.length > 1)
  const rest = all.filter((token) => !COMMON_WORDS.has(token))
  return rest.length > 0
    ? rest
    : all.filter((token) => token !== 'the' && token !== 'and')
}

/**
 * A matcher for one Property name. A search matches when it holds every
 * identifying word of the name (a name of three or more may miss one), allowing
 * the small typos above, or the name run together ("grandplaza"). A name with
 * nothing to look for matches nothing.
 */
export function createPropertyNameMatcher(name: string): (keyword: string) => boolean {
  const words = identifyingWords(name)
  if (words.length === 0) return () => false
  const needed = words.length >= LONG_NAME_WORDS ? words.length - 1 : words.length
  const runTogether = words.join('')

  return (keyword) => {
    const found = tokensOf(keyword)
    const present = words.filter((word) =>
      found.some((one) => sameWord(word, one)),
    ).length
    if (present >= needed) return true
    return words.length > 1 && found.join('').includes(runTogether)
  }
}
