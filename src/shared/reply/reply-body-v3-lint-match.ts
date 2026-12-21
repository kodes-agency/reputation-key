import type { Language } from '#/shared/reply/lint'

/*
 * Term matching for `reply-body-lint-v3`. Text is folded (accents removed,
 * lower case, one apostrophe). A trailing "$" or a term of four letters or fewer
 * is a whole word; a longer term matches at the start of a word.
 */

export type Dictionary = Readonly<Record<Language, readonly string[]>>
export type Compiled = Readonly<Record<Language, RegExp>>

export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’`´]/gu, "'")
}

function compile(terms: readonly string[], flags: string): RegExp {
  const alternatives = terms.map((term) => {
    const wholeWord = term.endsWith('$')
    const clean = fold(wholeWord ? term.slice(0, -1) : term).trim()
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/\s+/gu, '\\s+')
    const tail = wholeWord || clean.length <= 4 ? '(?![\\p{L}\\p{N}])' : ''
    return `${escaped}${tail}`
  })
  // eslint-disable-next-line security/detect-non-literal-regexp -- built once from fixed dictionaries; metacharacters are escaped
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join('|')})`, flags)
}

/** One test pattern per language. */
export function compileAll(dictionary: Dictionary): Compiled {
  return {
    en: compile(dictionary.en, 'u'),
    es: compile(dictionary.es, 'u'),
    bg: compile(dictionary.bg, 'u'),
  }
}

/** One pattern per language for finding every occurrence with its position. */
export function compileAllGlobal(dictionary: Dictionary): Compiled {
  return {
    en: compile(dictionary.en, 'gu'),
    es: compile(dictionary.es, 'gu'),
    bg: compile(dictionary.bg, 'gu'),
  }
}

export type Span = Readonly<{ start: number; end: number }>

export function spans(pattern: RegExp, text: string): readonly Span[] {
  return [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }))
}
