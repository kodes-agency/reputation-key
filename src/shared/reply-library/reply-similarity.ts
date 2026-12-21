export const REPLY_DUPLICATE_SIMILARITY_THRESHOLD = 0.8 as const

const GREETINGS = new Set(['dear', 'hello', 'hi', 'hola'])

function normalizedTokens(value: string): string[] {
  const [firstLine = '', ...remainingLines] = value.toLocaleLowerCase().split(/\r?\n/u)
  const greetingTokens = firstLine.match(/\p{Letter}+/gu) ?? []
  const bodyTokens = remainingLines.join(' ').match(/\p{Letter}+/gu) ?? []
  if (!GREETINGS.has(greetingTokens[0] ?? '')) {
    return [...greetingTokens, ...bodyTokens]
  }
  const withoutGreetingAndName = greetingTokens.slice(greetingTokens.length > 1 ? 2 : 1)
  return [...withoutGreetingAndName, ...bodyTokens]
}

function trigramsOf(tokens: readonly string[]): Set<string> {
  const result = new Set<string>()
  for (let index = 0; index + 2 < tokens.length; index += 1) {
    result.add(`${tokens[index]}\0${tokens[index + 1]}\0${tokens[index + 2]}`)
  }
  return result
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const gram of a) if (b.has(gram)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

export function replySimilarity(left: string, right: string): number {
  return jaccard(trigramsOf(normalizedTokens(left)), trigramsOf(normalizedTokens(right)))
}

export function maxSimilarity(candidate: string, recentTexts: readonly string[]): number {
  let maximum = 0
  for (const text of recentTexts)
    maximum = Math.max(maximum, replySimilarity(candidate, text))
  return maximum
}

export type ReplyParts = Readonly<{ text: string; body: string }>

const SHORT_BODY_WORDS = 3

/** Unicode, case, punctuation and whitespace removed; letters, marks and digits kept. */
function bodyTokens(body: string): string[] {
  return (
    body
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{Letter}\p{Mark}\p{Number}]+/gu) ?? []
  )
}

/**
 * An already separated body: equal words score 1 at any length, a differing body under
 * three words scores 0, and longer bodies use the three-word measure. An empty side has
 * nothing to compare and scores 0.
 */
function bodySimilarity(left: readonly string[], right: readonly string[]): number {
  if (left.length === 0 || right.length === 0) return 0
  if (
    left.length === right.length &&
    left.every((token, index) => token === right[index])
  )
    return 1
  if (left.length < SHORT_BODY_WORDS || right.length < SHORT_BODY_WORDS) return 0
  return jaccard(trigramsOf(left), trigramsOf(right))
}

/**
 * The highest whole-text and body scores against recent replies, each on its own, so a
 * shared greeting or signature cannot make different bodies look alike.
 */
export function replySimilarityByPart(
  candidate: ReplyParts,
  recent: readonly ReplyParts[],
): { text: number; body: number } {
  const candidateBody = bodyTokens(candidate.body)
  let body = 0
  for (const reply of recent)
    body = Math.max(body, bodySimilarity(candidateBody, bodyTokens(reply.body)))
  return {
    text: maxSimilarity(
      candidate.text,
      recent.map(({ text }) => text),
    ),
    body,
  }
}
