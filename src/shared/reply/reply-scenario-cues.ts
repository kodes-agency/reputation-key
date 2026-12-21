import type { ScenarioTopic } from './reply-scenario'
import {
  CUE_PATTERNS,
  type CuePattern,
  type Pattern,
  type ScenarioCueKind,
} from './reply-scenario-cue-patterns'
import {
  namesIn,
  pestBarIn,
  pestFamiliesIn,
  pestHarmIn,
  pestReviewSettles,
  pestSentenceIsPlain,
  pestSentenceIsSuccess,
  pestSentenceIsWork,
} from './reply-pest-control'

/** A denial negates a cue. Questions and second-hand reports leave it uncertain.
 * Only a payment the guest says was put right can be resolved. */
export type ScenarioCueStatus = 'active' | 'negated' | 'uncertain' | 'resolved'

export type ScenarioCue = Readonly<{
  kind: ScenarioCueKind
  status: ScenarioCueStatus
  /** This clause attributes the report to another place or a different reviewer. */
  attributed?: true
  /** A payment clause about a different hotel or restaurant, with nothing tying it to this one. */
  elsewhere?: true
  /** An injury the guest came in with ("my old running injuries"), with nothing tying it to this place. */
  priorCondition?: true
}>

/** Words before a cue that can deny it. */
const NEGATION_WINDOW = 4
/** Words before a topic that can dismiss it ("no tuvimos problemas con el aparcamiento"). */
const DISMISSAL_WINDOW = 6

const NEGATION =
  /^(?:no|not|never|without|nothing|none|neither|nor|cannot|\p{L}+n't|nunca|jamás|sin|ni|tampoco|nada|ningún|ninguna|ninguno|не|без|нито|никога|няма|нямаше|нищо|никакви|никакъв|никаква|никакво)$/u

/** Only a direct denial can clear a cue. "Not only" and intervening
 * subjects or conjunctions leave the concern open for review. */
const DENIAL_LINK =
  /^(?:been|get|got|any|a|an|were|was|have|had|me|nos|le|les|te|han|ha|hemos|había|hubo|mi|ни|ме|го|ми|ви|я|са|бе|бях|били|имаше)$/u

const OTHER_SOURCE =
  /(?:^| )(?:another|other|previous|last|otro|otra|anterior|друг|друга|друго|предишн\p{L}*) (?:hotel|property|restaurant|reviewer|review|restaurante|alojamiento|reseña|huésped|хотел\p{L}*|ресторант\p{L}*|отзив\p{L}*)(?: |$)/u

/** A payment clause that names another business, not another review. */
const OTHER_PLACE =
  /(?:^| )(?:another|other|previous|last|otro|otra|anterior|друг|друга|друго|предишн\p{L}*) (?:hotel|restaurant|restaurante|хотел\p{L}*|ресторант\p{L}*)(?: |$)/u
/** Words that tie such a clause back to this property. */
const TIES_HERE =
  /^(?:you|your|you're|here|this|they|them|both|did|one|place|same|too|also|again|likewise|aquí|también|igual|тук|също|същото)$/u

/** This conservative check can veto an exception, never establish a new cue. */
const POSSIBLE_HARM =
  /\b(?:allerg\p{L}*|anaphyl\p{L}*|epipens?|hives|reactions?|chok\p{L}*|swell\p{L}*|swollen|throat|breath\p{L}*|rash(?:es)?|sick\p{L}*|poison\p{L}*|burn\p{L}*|scald\p{L}*|blood|bled|bleed\p{L}*|glass|hair|plastic|metal|shards?|hurt\p{L}*|tore|torn|fell|fall\p{L}*|trip\p{L}*|fractur\p{L}*|broke\p{L}*|hit|worse\p{L}*|pain\p{L}*|aggravat\p{L}*|reinjur\p{L}*|hospital\p{L}*|er|emergency|urgent care|ambulance|911)\b/iu
export function possibleHarm(text: string): boolean {
  return POSSIBLE_HARM.test(text.normalize('NFKC'))
}
const GIVEN_SAMPLE =
  /^slipped (?:us|me) a (?:free |little )?(?:taste|sample) of (?:the |their )?(?:new |fresh )?(?:cardamom |cinnamon |chocolate |vanilla |lemon |blueberry )?(?:bun|roll|cake|bread|muffin|pastry|cookie|scone|coffee|soup|ice cream|gelato)$/u
/** "Here" locates the rehab only when the entire sentence puts the injury first in time. */
const REHAB_AFTER =
  /^(?:i started |i had |i did |i came here for )?(?:acl |knee |shoulder )?(?:rehab(?:ilitation)?|physical therapy|pt) (?:here )?after (?:a|an|my) \p{L}+ injury[.!]?$/iu
const INJURY_NOUN = /^injur(?:y|ies)$/u
/** Words just before an injury noun that make it one the guest brought with them. */
const PRIOR_INJURY =
  /^(?:old|older|previous|prior|past|chronic|lingering|recurring|existing|sports?|running|training|workout|gym|work|workplace|car|auto|skiing|football|soccer|basketball|tennis|golf|hockey|childhood|college|military)$/u
/** How many words before the injury noun the qualifier may sit ("my chronic back injury"). */
const PRIOR_INJURY_WINDOW = 2
/** Anywhere in the sentence, these tie an injury to this place or make it worse. */
const HARM_HERE =
  /^(?:here|you|your|yours|you're|this|these|at|during|while|after|from|worse|worsened|new|again|because|caus\p{L}*|aggravat\p{L}*|reinjur\p{L}*)$/u

/** Conditions, hedges and reports about other people or other places. */
const OPEN_MEANING =
  /^(?:if|whether|maybe|perhaps|might|unless|hope|hopefully|worried|afraid|another|elsewhere|previous|heard|apparently|supposedly|reviews|rumou?rs?|si|quizás|quizá|ojalá|dicen|dijeron|leí|otro|otra|otros|otras|anterior|parece|supuestamente|reseñas|ако|дали|ли|сякаш|чух|казаха|друг|друга|друго|други|предишн\p{L}*|отзиви|уж)$/u

/** A refund the guest is still waiting for. */
const STILL_OPEN = /^(?:still|yet|todavía|aún|sigo|seguimos|още|все)$/u

/** A refund the guest says reached them ("the refund came in", "was bigger than last year"). English only. */
const RECEIVED_REFUND = /^(?:came|arrived|received|landed|bigger|larger)$/u
/** Words that keep a received refund in question: part of it, late, wrong or only claimed. */
const SHORTFALL =
  /^(?:short|less|smaller|partial|partly|part|half|only|missing|wrong|late|delayed|waiting)$/u

/** The guest says the contested payment was put right, and nothing is left open. */
const RESOLUTION = /^(?:fixed|resolved|corrected|reversed|removed|sorted|solved)$/u
/** A bank dispute is still a dispute with the property, even once reversed. */
const BANK_DISPUTE = /^(?:bank|chargeback|dispute|disputed)$/u
const LINGERING = /^(?:still|yet|again|anymore|pending)$/u
const REPORTED =
  /^(?:said|says|told|promised|promise|claimed|claim|assured|assure|hope|hoped|say|says|only|partly|partially)$/u

const CLAUSE_BREAK = /[,;:()–—]|\s-\s/u
const CLAUSE_WORD = /^(?:but|although|however|pero|aunque|sino|но|ала|обаче|ама)$/u
const WORD = /[\p{L}\p{N}']+/gu

/**
 * After a negation these say the topic did not matter ("no problems with the
 * parking", "we did not use the parking"). Without one, "no parking space"
 * is still about parking.
 */
const NOTHING_WRONG =
  /^(?:problems?|issues?|complaints?|wrong|use|used|need|needed|problemas?|quejas?|inconvenientes?|usamos|usar|necesitamos|проблем\p{L}*|оплакван\p{L}*|ползвахме|използвахме|нуждаехме)$/u

/** "Never had bed bugs until we stayed", "before this stay": only the time before is denied. */
const UNTIL = /^(?:until|till|til|before|prior|hasta|antes|докато|преди)$/u
/** "Until closing", "hasta el último día": a time, once a second verb carries it. */
const UNTIL_TIME =
  /^(?:closing|close|checkout|check|noon|midnight|now|then|today|tonight|tomorrow|late|dawn|morning|evening|night|end|last|next|\d+|último|última|fin|cierre|mañana|noche|последн\p{L}*|края|сутринта|вечерта|полунощ|днес|утре)$/u
const UNTIL_ARTICLE = /^(?:the|a|an|el|la|los|las)$/u
/**
 * "And we ate there until closing": "and" starts a second verb, unless it only
 * adds to what is denied ("no bed bugs and no mold until"). "Or" always adds:
 * "no bed bugs or anything until checkout".
 */
const UNTIL_JOIN = /^(?:and|y|e|и)$/u
const UNTIL_LIST =
  /^(?:no|any|anything|nothing|other|others|the|a|an|ni|nada|ning[uú]n\p{L}*|нито|нищо)$/u

export function barsPestWork(sentence: string): boolean {
  return pestBarIn(tokensOf(sentence))
}

export function namesPestHarm(text: string): boolean {
  return pestHarmIn(tokensOf(text))
}

/** Contrast the clause splitter drops: "got rid of the roaches but the bed bugs ...". */
const CONTRAST =
  /^(?:but|although|however|though|yet|except|pero|aunque|sino|excepto|salvo|но|ала|обаче|ама|освен)$/u

/** A reply can name a pest only with a plain, uncontradicted report of success. */
export function pestSuccessFamilies(sentences: readonly string[]): ReadonlySet<string> {
  const read = sentences.map((sentence) => ({
    sentence,
    tokens: tokensOf(sentence),
    names: namesIn(sentence),
  }))
  if (
    !read.every(({ tokens, names }) => pestSentenceIsPlain(tokens, names)) ||
    !pestReviewSettles(read.map(({ tokens }) => tokens))
  )
    return new Set()
  return new Set(
    read.flatMap(({ sentence, tokens, names }) =>
      pestSentenceIsSuccess(tokens, names) &&
      !words(sentence.toLowerCase()).some((word) => CONTRAST.test(word))
        ? [...pestFamiliesIn(tokens)]
        : [],
    ),
  )
}

export function pestFamiliesOf(text: string): ReadonlySet<string> {
  return pestFamiliesIn(tokensOf(text))
}

function tokensOf(text: string): readonly string[] {
  return clausesOf(text).flat()
}

const DEVICE_WINDOW = 2

const TOPIC_ANCHORS: Readonly<Record<ScenarioTopic, readonly Pattern[]>> = {
  parking: [
    {
      parts: [
        /^(?:parking|carpark|valet|aparcamiento|estacionamiento|aparcar|estacionar|паркинг\p{L}*|паркира\p{L}*|паркомяст\p{L}*)$/u,
      ],
      gap: 0,
    },
    { parts: [/^car$/u, /^park$/u], gap: 0 },
  ],
  waiting_time: [
    {
      parts: [
        /^(?:wait|waited|waiting|queue|queued|queues|delay|delayed|delays|espera|esperas|esperando|demora|demoras|retraso|retrasos|cola|colas|tardaron|tardó|tardanza|чакане|чакахме|чакаха|чаках|чакал|чакала|чакали|опашка|опашката|опашки|забавяне|забавянето)$/u,
      ],
      gap: 0,
    },
    {
      parts: [
        /^esper(?:amos|é|aron|ó)$/u,
        /^(?:minutos|hora|horas|mucho|demasiado|rato)$/u,
      ],
      gap: 2,
    },
  ],
  room_cleanliness: [
    {
      parts: [
        /^(?:room|rooms|bathroom|bathrooms|bed|beds|sheets|linen|towels?|toilet|shower|carpet|pillows?|habitaci[oó]n|habitaciones|cuarto|baño|cama|camas|sábanas|toallas?|ducha|alfombra|almohadas?|ста(?:я|ята|и|ите)|баня|банята|бани|легл\p{L}*|чаршаф\p{L}*|кърп\p{L}*|хавлии|душ|тоалетна\p{L}*|мокет\p{L}*|възглав\p{L}*)$/u,
      ],
      gap: 0,
    },
  ],
}

/** Room cleanliness needs both a room word and a cleanliness word. */
const CLEANLINESS =
  /^(?:clean|cleaned|cleaning|cleanliness|unclean|dirty|filthy|dust|dusty|stain|stains|stained|grime|grimy|spotless|untidy|limpi\p{L}*|suci[oa]s?|suciedad|polvo|manchas?|manchad\p{L}*|mugre|impecable|чист\p{L}*|нечист\p{L}*|мръсн\p{L}*|мръсотия|прах|праха|петна|петно)$/u

function words(text: string): readonly string[] {
  return [...text.matchAll(WORD)]
    .map((match) => match[0].replace(/^'+|'+$/gu, ''))
    .filter((word) => word.length > 0)
}

function clausesOf(sentence: string): readonly (readonly string[])[] {
  const normal = sentence
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’`´]/gu, "'")
    // A Bulgarian relative clause after a comma can qualify the very item
    // being disputed. Keep it with the charge, unlike independent clauses.
    .replace(/,\s+(?=ко(?:йто|ято|ето|ито)\s)/gu, ' ')
  const clauses: string[][] = []
  for (const part of normal.split(CLAUSE_BREAK)) {
    let current: string[] = []
    for (const word of words(part)) {
      if (CLAUSE_WORD.test(word)) {
        if (current.length > 0) clauses.push(current)
        current = []
      } else {
        current.push(word)
      }
    }
    if (current.length > 0) clauses.push(current)
  }
  return clauses
}

/** Start and end (exclusive) of each place where the parts follow in order. */
function matchesOf(
  tokens: readonly string[],
  pattern: Pattern,
): readonly Readonly<{ start: number; end: number }>[] {
  const found: { start: number; end: number }[] = []
  const [first, ...rest] = pattern.parts
  if (first === undefined) return found
  tokens.forEach((token, start) => {
    if (!first.test(token)) return
    let at = start
    for (const part of rest) {
      const limit = Math.min(tokens.length, at + 2 + pattern.gap)
      const next = tokens
        .slice(at + 1, limit)
        .findIndex((candidate) => part.test(candidate))
      if (next < 0) return
      at = at + 1 + next
    }
    found.push({ start, end: at + 1 })
  })
  return found
}

function denialBefore(tokens: readonly string[], start: number) {
  const before = tokens.slice(Math.max(0, start - NEGATION_WINDOW), start)
  const position = before.findIndex((word) => NEGATION.test(word))
  if (position === -1) return 'none'
  return before.slice(position + 1).every((word) => DENIAL_LINK.test(word))
    ? 'direct'
    : 'uncertain'
}

function opensMeaning(
  sentence: string,
  clauses: readonly (readonly string[])[],
): boolean {
  if (/[?¿]/u.test(sentence)) return true
  return clauses.some((tokens) => tokens.some((token) => OPEN_MEANING.test(token)))
}

// A deposit that is "no longer held" has been released. A guest who
// "never received a refund" is still contesting the transaction.
const HOLD_DENIED = /(?:^| )(?:not|never|no longer|no(?: está| sigue)?|не(?: е| беше)?)$/u
const CONJUNCTION = /^(?:and|or|y|o|и|или)$/u
const PRONOUN_BEFORE_USE = /^(?:lo|la|los|las|го|я|ги)$/u

/** A word that makes the cue something else sits within two words of it. */
function near(
  except: NonNullable<CuePattern['exceptNear']>,
  tokens: readonly string[],
  at: Readonly<{ start: number; end: number }>,
): boolean {
  const before = tokens.slice(Math.max(0, at.start - DEVICE_WINDOW), at.start)
  const after = tokens.slice(at.end, at.end + DEVICE_WINDOW)
  return (
    before.some((word) => except.before.test(word)) ||
    after.some((word) => except.after.test(word))
  )
}

type CueSpan = Readonly<{ start: number; end: number }>
type Denial = ReturnType<typeof denialBefore>

/** A negative phrase can deny the fault or describe one. */
function equipmentStatus(
  tokens: readonly string[],
  at: CueSpan,
  open: boolean,
  denied: Denial,
) {
  const span = tokens.slice(at.start, at.end)
  const fault = denialBefore(span, span.length - 1)
  if (fault === 'none') return undefined
  return fault === 'direct' && !open && denied === 'none' ? 'negated' : 'uncertain'
}

function missingReturnStatus(
  tokens: readonly string[],
  at: CueSpan,
  open: boolean,
  denied: Denial,
  following: readonly string[],
) {
  if (denied !== 'none') return 'active'
  if (open) return 'uncertain'
  if (tokens.some((token) => STILL_OPEN.test(token))) return 'active'
  return receivedRefund(tokens, at, following) ? null : 'uncertain'
}

/** A conjunction can identify a different service from the one charged. */
function unusedServiceStatus(tokens: readonly string[], at: CueSpan) {
  const words = tokens.slice(at.start, at.end)
  const link = words.findIndex((word) => CONJUNCTION.test(word))
  if (link < 0) return undefined
  const object = tokens[at.end]
  const implicit =
    !object ||
    object === 'it' ||
    object === 'them' ||
    words.slice(link + 1).some((word) => PRONOUN_BEFORE_USE.test(word))
  return implicit ? 'uncertain' : null
}

function depositHoldStatus(tokens: readonly string[], at: CueSpan, open: boolean) {
  const link = tokens.slice(at.start + 1, at.end - 1)
  if (!link.some((word) => NEGATION.test(word))) return undefined
  return !open && HOLD_DENIED.test(link.join(' ')) ? 'negated' : 'uncertain'
}

type ClauseEvidence = Readonly<{
  open: boolean
  unsettled: () => boolean
  following: readonly string[]
  preceding: readonly string[]
}>

function specialStatus(
  pattern: CuePattern,
  tokens: readonly string[],
  at: CueSpan,
  denied: Denial,
  evidence: ClauseEvidence,
): ScenarioCueStatus | null | undefined {
  const { open, following } = evidence
  switch (pattern.meaning) {
    case 'equipment':
      return equipmentStatus(tokens, at, open, denied)
    case 'missing_return':
      return missingReturnStatus(tokens, at, open, denied, following)
    case 'unused_service':
      return unusedServiceStatus(tokens, at)
    case 'deposit_hold':
      return depositHoldStatus(tokens, at, open)
    default:
      return undefined
  }
}

function statusOf(
  pattern: CuePattern,
  tokens: readonly string[],
  at: CueSpan,
  evidence: ClauseEvidence,
): ScenarioCueStatus | null {
  if (pattern.exceptBefore?.test(tokens[at.end] ?? '')) return null
  if (pattern.exceptNear && near(pattern.exceptNear, tokens, at)) return null
  const denied = denialBefore(tokens, at.start)
  const special = specialStatus(pattern, tokens, at, denied, evidence)
  if (special !== undefined) return special
  if (denied === 'uncertain') return 'uncertain'
  const later = tokens.slice(at.end)
  if (denied === 'direct') {
    // A serious report can deny only the time before this experience.
    const before = [...evidence.preceding, ...tokens.slice(0, at.start)]
    const limited =
      pattern.kind === 'serious' &&
      (deniedOnlyBefore([...later, ...evidence.following]) ||
        before.some((token) => UNTIL.test(token)))
    return limited ? 'uncertain' : 'negated'
  }
  if (evidence.open || later.some((token) => NEGATION.test(token))) return 'uncertain'
  const settled =
    pattern.kind === 'dispute' &&
    pattern.meaning === 'statement' &&
    later.some((token) => RESOLUTION.test(token)) &&
    !tokens.some((token) => REPORTED.test(token)) &&
    !evidence.unsettled()
  return settled ? 'resolved' : 'active'
}

/** "Just like she promised", "as they said": a promise kept, not a claim. */
const KEPT_AS = /^(?:as|like)$/u
const KEPT_BY = /^(?:she|he|they|we|you|i|it)$/u
const KEPT_WORD = /^(?:promised|said|told|assured|hoped)$/u

function keptPromise(tokens: readonly string[], index: number): boolean {
  if (!KEPT_WORD.test(tokens[index] ?? '')) return false
  const before = tokens[index - 1] ?? ''
  return (
    KEPT_AS.test(before) ||
    (KEPT_BY.test(before) && KEPT_AS.test(tokens[index - 2] ?? ''))
  )
}

/**
 * "The refund came in under three weeks": money the guest received is not
 * money they are waiting for. Any denial, shortfall or report in its clause or
 * a later one keeps the cue; a promise kept ("landed just like she promised")
 * is no report.
 */
function receivedRefund(
  tokens: readonly string[],
  at: Readonly<{ start: number; end: number }>,
  following: readonly string[],
): boolean {
  const others = [...tokens.slice(0, at.start), ...tokens.slice(at.end)]
  // "Nine days later" says when it came; "later than expected" says it was late.
  const lateAgainst = others.some(
    (token, i) => token === 'later' && others[i + 1] === 'than',
  )
  const doubts = (words: readonly string[]) =>
    words.some(
      (token, index) =>
        NEGATION.test(token) ||
        SHORTFALL.test(token) ||
        (REPORTED.test(token) && !keptPromise(words, index)),
    )
  return (
    others.some((token) => RECEIVED_REFUND.test(token)) &&
    !lateAgainst &&
    !doubts(others) &&
    !doubts(following)
  )
}

/**
 * "Until we stayed", "until last night", "before their visit", in this clause,
 * a later one or a next sentence that opens with it: the denial covers only
 * the time before. A time ends the denial only after a second verb: "never got
 * sick and ate there until closing" (see UNTIL_JOIN).
 */
function deniedOnlyBefore(after: readonly string[]): boolean {
  return after.some((token, index) => {
    if (!UNTIL.test(token)) return false
    const secondVerb = after
      .slice(0, index)
      .some((word, at) => UNTIL_JOIN.test(word) && !UNTIL_LIST.test(after[at + 1] ?? ''))
    if (!secondVerb) return true
    const next = UNTIL_ARTICLE.test(after[index + 1] ?? '') ? index + 2 : index + 1
    const word = after[next]
    return word === undefined || !UNTIL_TIME.test(word)
  })
}

/**
 * "... in 20 years of travel... until this motel.", "That is, until this
 * stay.": a next sentence with "until" among its first words, not a closer
 * ("Until next time!", "Before long we'll be back").
 */
const UNTIL_OPENING = 4
const UNTIL_CLOSER = /^(?:next|later|soon|then|long|our|we|you|tomorrow|now)$/u
function untilOpening(next: string | undefined): readonly string[] {
  if (next === undefined) return []
  const tokens = tokensOf(next)
  return tokens
    .slice(0, UNTIL_OPENING)
    .some((token, at) => UNTIL.test(token) && !UNTIL_CLOSER.test(tokens[at + 1] ?? ''))
    ? tokens
    : []
}

/** "my old running injuries": an injury noun with a prior-condition word just before it. */
function priorInjury(tokens: readonly string[], start: number): boolean {
  if (!INJURY_NOUN.test(tokens[start] ?? '')) return false
  return tokens
    .slice(Math.max(0, start - PRIOR_INJURY_WINDOW), start)
    .some((token) => PRIOR_INJURY.test(token))
}

/** Runs `compute` once, on first use: most sentences never need the answer. */
function once(compute: () => boolean): () => boolean {
  let value: boolean | undefined
  return () => (value ??= compute())
}

export type ScenarioCueOptions = Readonly<{
  reviewRisk?: boolean
  /** The caller checked the category and the whole review for hazards. */
  pestControl?: boolean
  /** This sentence names the earlier problem in a fully checked account of the work. */
  priorPest?: boolean
  /** The review's next sentence: one that opens with "until" ends this one's denial. */
  next?: string
}>

function sentenceEvidence(
  sentence: string,
  options: ScenarioCueOptions,
  clauses: readonly (readonly string[])[],
) {
  const risk = options.reviewRisk ?? possibleHarm(sentence)
  const open = opensMeaning(sentence, clauses)
  // Anything in the sentence that keeps the dispute open, in any clause.
  const unsettled = once(() =>
    clauses.some((tokens, index) =>
      tokens.some(
        (token) =>
          LINGERING.test(token) ||
          REPORTED.test(token) ||
          BANK_DISPUTE.test(token) ||
          (index > 0 && NEGATION.test(token)),
      ),
    ),
  )
  const harmHere = once(
    () =>
      (risk || !REHAB_AFTER.test(sentence.trim())) &&
      clauses.some((tokens) => tokens.some((token) => HARM_HERE.test(token))),
  )
  // The whole sentence decides whether its pests are the work.
  const pestWork = once(
    () =>
      options.pestControl === true &&
      (options.priorPest === true ||
        pestSentenceIsWork(clauses.flat(), namesIn(sentence))),
  )
  return { risk, open, unsettled, harmHere, pestWork }
}

function isGivenSample(tokens: readonly string[], start: number) {
  return (
    tokens[start] === 'slipped' &&
    tokens.length - start <= 11 &&
    GIVEN_SAMPLE.test(tokens.slice(start).join(' '))
  )
}

type ClauseCues = Readonly<{
  risk: boolean
  attributed: boolean
  elsewhere: () => boolean
  harmHere: () => boolean
  shape: ClauseEvidence
}>

function cueFromMatch(
  pattern: CuePattern,
  tokens: readonly string[],
  at: CueSpan,
  clause: ClauseCues,
): ScenarioCue | null {
  const { risk, attributed, elsewhere, harmHere, shape } = clause
  if (!risk && isGivenSample(tokens, at.start)) return null
  const status = statusOf(pattern, tokens, at, shape)
  if (status === null) return null
  return {
    kind: pattern.kind,
    status,
    ...(attributed ? { attributed: true } : {}),
    ...(pattern.kind === 'dispute' && elsewhere() ? { elsewhere: true } : {}),
    ...(priorInjury(tokens, at.start) && !harmHere() ? { priorCondition: true } : {}),
  }
}

function cuesInClause(
  tokens: readonly string[],
  evidence: ReturnType<typeof sentenceEvidence>,
  following: readonly string[],
  preceding: readonly string[],
): ScenarioCue[] {
  const { risk, open, unsettled, harmHere, pestWork } = evidence
  const text = tokens.join(' ')
  const attributed = OTHER_SOURCE.test(text)
  const elsewhere = once(
    () => OTHER_PLACE.test(text) && !tokens.some((token) => TIES_HERE.test(token)),
  )
  const shape: ClauseEvidence = {
    open: open || attributed,
    unsettled,
    following,
    preceding,
  }
  const clause = { risk, attributed, elsewhere, harmHere, shape }
  const cues: ScenarioCue[] = []
  for (const pattern of CUE_PATTERNS) {
    if (pattern.pest && pestWork()) continue
    for (const at of matchesOf(tokens, pattern)) {
      const cue = cueFromMatch(pattern, tokens, at, clause)
      if (cue) cues.push(cue)
    }
  }
  return cues
}

/** Every safety and payment cue in one sentence, one entry per occurrence. */
export function findScenarioCues(
  sentence: string,
  options: ScenarioCueOptions = {},
): readonly ScenarioCue[] {
  const clauses = clausesOf(sentence)
  const evidence = sentenceEvidence(sentence, options, clauses)
  const opening = untilOpening(options.next)
  return clauses.flatMap((tokens, index) => {
    const following = [...clauses.slice(index + 1).flat(), ...opening]
    const preceding = clauses.slice(0, index).flat()
    return cuesInClause(tokens, evidence, following, preceding)
  })
}

function isTopic(key: string): key is ScenarioTopic {
  return Object.hasOwn(TOPIC_ANCHORS, key)
}

/** A negation followed closely by a "nothing wrong" word, before the topic word. */
function dismissedBefore(tokens: readonly string[], start: number): boolean {
  const from = Math.max(0, start - DISMISSAL_WINDOW)
  return tokens.slice(from, start).some((token, offset) => {
    if (!NEGATION.test(token)) return false
    const after = tokens.slice(from + offset + 1, Math.min(start, from + offset + 3))
    return after.some((word) => NOTHING_WRONG.test(word))
  })
}

function topicStated(topic: ScenarioTopic, tokens: readonly string[]): boolean {
  if (topic === 'room_cleanliness' && !tokens.some((token) => CLEANLINESS.test(token))) {
    return false
  }
  return TOPIC_ANCHORS[topic].some((pattern) =>
    matchesOf(tokens, pattern).some((at) => !dismissedBefore(tokens, at.start)),
  )
}

/**
 * Narrow topics the sentence plainly talks about, praise or complaint alike.
 * A dismissed, hedged or second-hand mention never counts.
 */
export function findTopicCues(sentence: string): ReadonlySet<ScenarioTopic> {
  const clauses = clausesOf(sentence)
  const topics = new Set<ScenarioTopic>()
  if (opensMeaning(sentence, clauses)) return topics
  for (const topic of Object.keys(TOPIC_ANCHORS).filter(isTopic)) {
    if (clauses.some((tokens) => topicStated(topic, tokens))) topics.add(topic)
  }
  return topics
}
