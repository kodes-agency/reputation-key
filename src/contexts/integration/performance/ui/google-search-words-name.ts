// Does a search seem to use the Property's name? A guess made in the browser:
// the page words it as "seem to", never as a fact. Lowercase, no accents, no
// punctuation; common words (hotel, inn, restaurant...) are set aside only when
// something else of the name is left to look for. Small typos are forgiven, but
// only where a short word could not become another word by mistake. Cyrillic is
// read in Latin letters, and a word of at least 7 letters may differ by two
// letters when the two alphabets differ.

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
  'restorant',
  'kafe',
  'apartament',
  'apartamenti',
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

/** The two spellings of one name stray further apart across alphabets ("ambians", "ambiance"). */
const CROSS_ALPHABET_MIN_LETTERS = 7

/** "joe" and "joes" are one word: forgiven on words of this many letters or more. */
const PLURAL_MIN_LETTERS = 3

const CYRILLIC = /\p{Script=Cyrillic}/u

/** The official Bulgarian romanization, plus the Russian ё, ы and э. */
const LATIN_OF: Readonly<Record<string, string>> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sht',
  ъ: 'a',
  ы: 'y',
  ь: 'y',
  э: 'e',
  ю: 'yu',
  я: 'ya',
}

/** Lowercase, with Cyrillic spelled in Latin letters. */
const toLatin = (text: string): string =>
  text
    // Composed first, so "й" stays one letter.
    .normalize('NFC')
    .toLowerCase()
    // The official spelling of this ending: "София" is "Sofia".
    .replace(/ия(?!\p{L})/gu, 'ia')
    .replace(/\p{Script=Cyrillic}/gu, (letter) => LATIN_OF[letter] ?? letter)

const tokensOf = (text: string): readonly string[] =>
  toLatin(text)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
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

/** True when at most `edits` inserted, dropped or changed letters separate `a` and `b`. */
function isWithinEdits(a: string, b: string, edits: number): boolean {
  let start = 0
  while (start < a.length && a[start] === b[start]) start += 1
  const restA = a.slice(start)
  const restB = b.slice(start)
  if (restA.length === 0 || restB.length === 0)
    return Math.max(restA.length, restB.length) <= edits
  if (edits === 0) return false
  return (
    isWithinEdits(restA.slice(1), restB.slice(1), edits - 1) ||
    isWithinEdits(restA.slice(1), restB, edits - 1) ||
    isWithinEdits(restA, restB.slice(1), edits - 1)
  )
}

/** The same word, or a typo of it the rules above allow. */
function sameWord(word: string, found: string, isOtherAlphabet: boolean): boolean {
  if (word === found) return true
  const shortest = Math.min(word.length, found.length)
  if (shortest >= PLURAL_MIN_LETTERS && (word === `${found}s` || found === `${word}s`))
    return true
  if (shortest >= SWAP_MIN_LETTERS && isSwap(word, found)) return true
  if (shortest < EDIT_MIN_LETTERS) return false
  const edits = isOtherAlphabet && shortest >= CROSS_ALPHABET_MIN_LETTERS ? 2 : 1
  return isWithinEdits(word, found, edits)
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
  const isNameCyrillic = CYRILLIC.test(name)

  return (keyword) => {
    const found = tokensOf(keyword)
    const isOtherAlphabet = CYRILLIC.test(keyword) !== isNameCyrillic
    const same = (word: string, one: string): boolean =>
      wholeName && COMMON_WORDS.has(word)
        ? word === one
        : sameWord(word, one, isOtherAlphabet)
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
