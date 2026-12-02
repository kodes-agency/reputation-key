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

/** "joe" and "joes" are one word: forgiven on words of this many letters or more. */
const PLURAL_MIN_LETTERS = 3

const tokensOf = (text: string): readonly string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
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
  if (shortest >= PLURAL_MIN_LETTERS && (word === `${found}s` || found === `${word}s`))
    return true
  if (shortest >= SWAP_MIN_LETTERS && isSwap(word, found)) return true
  return shortest >= EDIT_MIN_LETTERS && isOneEdit(word, found)
}

type NameWords = Readonly<{
  /** Words a search must hold (a long name may miss one). */
  words: readonly string[]
  /** True when `words` is the whole name, common words included: matched exactly. */
  wholeName: boolean
}>

/** Marks the words of `tokens` that are a whole area term (a town of two words) in a row. */
function areaIndexes(
  tokens: readonly string[],
  areaTerms: readonly string[],
): ReadonlySet<number> {
  const marked = new Set<number>()
  for (const term of areaTerms) {
    const words = tokensOf(term)
    if (words.length === 0) continue
    for (let start = 0; start + words.length <= tokens.length; start += 1) {
      if (words.every((word, offset) => tokens[start + offset] === word)) {
        words.forEach((_, offset) => marked.add(start + offset))
      }
    }
  }
  return marked
}

/**
 * The words of the name that identify it: the name without common words and
 * without the town it sits in, unless that leaves nothing. A name made only of
 * a town and common words ("Port Ellis Inn") needs the whole name, or a search
 * for "hotels in port ellis" would be taken for it. Single letters are set
 * aside too: the "B"s of "B&B" are not words anyone searches for. A single
 * identifying word that is also an everyday word for the business ("The Coffee
 * House") asks for the whole name too.
 */
function nameWords(
  name: string,
  areaTerms: readonly string[],
  genericWords: ReadonlySet<string>,
): NameWords {
  const tokens = tokensOf(name).filter((token) => token.length > 1)
  const inArea = areaIndexes(tokens, areaTerms)
  const identifying = tokens.filter(
    (token, index) => !COMMON_WORDS.has(token) && !inArea.has(index),
  )
  const whole = tokens.filter((token) => token !== 'the' && token !== 'and')
  if (identifying.length === 0) {
    return { words: whole, wholeName: inArea.size > 0 }
  }
  const onlyGeneric = identifying.length === 1 && genericWords.has(identifying[0] ?? '')
  return onlyGeneric
    ? { words: whole, wholeName: true }
    : { words: identifying, wholeName: false }
}

/**
 * A matcher for one Property name. A search matches when it holds every
 * identifying word of the name, allowing the small typos above, or the name
 * run together ("grandplaza"). A name of three may miss one word, never its
 * first. A name with nothing to look for matches nothing.
 */
export function createPropertyNameMatcher(
  name: string,
  areaTerms: readonly string[] = [],
  genericWords: ReadonlySet<string> = new Set(),
): (keyword: string) => boolean {
  const { words, wholeName } = nameWords(name, areaTerms, genericWords)
  if (words.length === 0) return () => false
  const flexible = !wholeName && words.length >= LONG_NAME_WORDS
  const runTogether = words.join('')
  const same = (word: string, found: string): boolean =>
    wholeName && COMMON_WORDS.has(word) ? word === found : sameWord(word, found)

  return (keyword) => {
    const found = tokensOf(keyword)
    const has = (word: string): boolean => found.some((one) => same(word, one))
    if (flexible) {
      const present = words.filter(has).length
      const enough = words.length === LONG_NAME_WORDS ? has(words[0] ?? '') : true
      if (present >= words.length - 1 && enough) return true
    } else if (words.every(has)) {
      return true
    }
    return words.length > 1 && found.join('').includes(runTogether)
  }
}
