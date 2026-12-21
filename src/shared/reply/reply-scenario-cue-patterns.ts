/** English, Spanish and Bulgarian cues can withhold a result, never establish a concern.
 * The tested examples need a fluent reviewer's approval before activation. */

export type ScenarioCueKind = 'serious' | 'dispute'

export type Pattern = Readonly<{
  parts: readonly RegExp[]
  /** Most words allowed between two consecutive parts. */
  gap: number
}>

export type CuePattern = Pattern &
  Readonly<{
    kind: ScenarioCueKind
    /** A price comparison or a room type, rather than a second transaction. */
    exceptBefore?: RegExp
    /** What a negation means depends on the event it qualifies. */
    meaning:
      | 'statement'
      | 'missing_return'
      | 'deposit_hold'
      | 'unused_service'
      | 'equipment'
    /** A pest: the work itself at a pest-control business, when its sentence says so. */
    pest?: true
    /** Words just before or after that make it something else ("wireless mouse"). */
    exceptNear?: Readonly<{ before: RegExp; after: RegExp }>
  }>

function serious(...parts: RegExp[]): CuePattern {
  return { kind: 'serious', parts, gap: 1, meaning: 'statement' }
}

function pest(...parts: RegExp[]): CuePattern {
  return { ...serious(...parts), pest: true }
}

function equipment(subject: RegExp, fixture: RegExp, fault: RegExp): CuePattern {
  return { ...serious(subject, fixture, fault), gap: 3, meaning: 'equipment' }
}

function dispute(gap: number, ...parts: RegExp[]): CuePattern {
  return { kind: 'dispute', parts, gap, meaning: 'statement' }
}

function unusedService(gap: number, ...parts: RegExp[]): CuePattern {
  return { ...dispute(gap, ...parts), meaning: 'unused_service' }
}

function hold(...parts: RegExp[]): CuePattern {
  return { ...dispute(3, ...parts), meaning: 'deposit_hold' }
}

function refund(...parts: RegExp[]): CuePattern {
  return { kind: 'dispute', parts, gap: 3, meaning: 'missing_return' }
}

/** A computer or cartoon mouse, not a pest. Two words either side. */
const MOUSE_DEVICE = {
  before:
    /^(?:wireless|computer|optical|gaming|usb|bluetooth|laptop|mickey|minnie|inalámbrico|ordenador|компютърн\p{L}*|безжичн\p{L}*)$/u,
  after:
    /^(?:pads?|keyboards?|ears|pancakes?|clicks?|cursor|buttons?|ordenador|computadora|port[aá]til|teclado|лаптоп\p{L}*|компютър\p{L}*|клавиатур\p{L}*)$/u,
} as const
export const CUE_PATTERNS: readonly CuePattern[] = [
  // Pests, mould, illness and food safety.
  pest(/^bed$/u, /^bugs?$/u),
  pest(/^(?:bedbugs?|cockroach(?:es)?|roach(?:es)?|rats?|mice|rodents?|fleas?)$/u),
  { ...pest(/^(?:mouse|rat[oó]n|мишк\p{L}*)$/u), exceptNear: MOUSE_DEVICE },
  serious(/^mou?ldy?$/u),
  serious(/^food$/u, /^poisoning$/u),
  serious(/^(?:got|became|fell)$/u, /^(?:sick|ill)$/u),
  serious(/^(?:vomit\p{L}*|diarrh\p{L}*|undercooked)$/u),
  pest(/^(?:chinches?|cucarachas?|ratas?|ratones|roedor(?:es)?|pulgas?)$/u),
  serious(/^(?:moho|intoxicaci[oó]n)$/u),
  serious(/^(?:enferm(?:é|amos|aron|ó)|v[oó]mit\p{L}*|diarrea)$/u),
  pest(/^(?:дървениц\p{L}*|хлебарк\p{L}*|плъх\p{L}*|гризач\p{L}*|бълх\p{L}*)$/u),
  serious(/^(?:мухъл|мухъла|плесен\p{L}*)$/u),
  serious(/^(?:отрав\p{L}*|разболя\p{L}*|повръщ\p{L}*|диария)$/u),
  // Injury and unsafe equipment.
  serious(/^(?:injur\p{L}*|slipped)$/u),
  serious(/^(?:exposed|bare)$/u, /^(?:wires?|wiring|cables?)$/u),
  serious(/^electric\p{L}*$/u, /^shock$/u),
  equipment(
    /^(?:fire|emergency)$/u,
    /^(?:exit|door)$/u,
    /^(?:blocked|chained|locked|obstructed)$/u,
  ),
  serious(
    /^(?:blocked|chained|locked|obstructed)$/u,
    /^(?:fire|emergency)$/u,
    /^(?:door|exit)$/u,
  ),
  equipment(/^(?:smoke|co)$/u, /^(?:alarm|detector)$/u, /^(?:missing|broken|disabled)$/u),
  serious(/^(?:missing|broken|disabled)$/u, /^(?:smoke|co)$/u, /^(?:detector|alarm)$/u),
  serious(/^gas$/u, /^leaks?$/u),
  serious(/^(?:smell|smelled|smelt|smelling|odor)$/u, /^gas$/u),
  serious(/^carbon$/u, /^monoxide$/u, /^(?:leak|exposure|alert|warning)$/u),
  {
    ...serious(/^door$/u, /^(?:wouldn't|won't|doesn't|didn't|cannot|not)$/u, /^lock$/u),
    gap: 3,
  },
  serious(/^(?:lesi[oó]n|lesiones|herid[oa]s?|quemadura|resbal(?:é|ó|amos|aron))$/u),
  serious(/^cables?$/u, /^(?:pelados?|expuestos?)$/u),
  serious(/^descarga$/u, /^el[eé]ctrica$/u),
  serious(/^(?:нарани\p{L}*|наранен\p{L}*|контуз\p{L}*|подхлъзн\p{L}*)$/u),
  serious(/^оголен\p{L}*$/u, /^(?:кабел\p{L}*|жиц\p{L}*)$/u),
  // Discrimination, theft, harassment and legal threats.
  serious(/^(?:discriminat\p{L}*|racis[mt]\p{L}*|homophob\p{L}*)$/u),
  serious(/^(?:stole|stolen|theft|robbed|harass\p{L}*|assault\p{L}*|groped)$/u),
  serious(/^(?:lawyers?|attorneys?|lawsuit|sue|suing)$/u),
  serious(/^legal$/u, /^action$/u),
  serious(/^(?:call|called|calling)$/u, /^police$/u),
  serious(/^police$/u, /^report$/u),
  serious(/^(?:discrimin\p{L}*|racis\p{L}*|homof[oó]b\p{L}*)$/u),
  serious(/^(?:rob(?:o|os|aron|ó|ado|ada|ados|adas)|hurto)$/u),
  serious(/^(?:acos(?:o|ó|aron|ador|adora)|agredi\p{L}*|agresi[oó]n)$/u),
  serious(/^(?:abogad[oa]s?|denunci\p{L}*)$/u),
  serious(/^(?:llam\p{L}*)$/u, /^polic[ií]a$/u),
  serious(/^(?:дискриминац\p{L}*|расис\p{L}*|расизъм)$/u),
  serious(
    /^(?:открадн\p{L}*|кражб\p{L}*|обраха|тормоз\p{L}*|нападна\p{L}*|посегна\p{L}*)$/u,
  ),
  serious(/^(?:адвокат\p{L}*|съдя|съдим|полиция\p{L}*)$/u),
  // Contested transactions.
  dispute(3, /^(?:charged|charge|billed)$/u, /^twice$/u),
  {
    ...dispute(2, /^(?:pay|paid)$/u, /^twice$/u),
    exceptBefore: /^(?:as|the|what|my|our)$/u,
  },
  dispute(2, /^(?:charged|billed)$/u, /^(?:two|2)$/u, /^times$/u),
  {
    ...dispute(2, /^(?:charged|billed)$/u, /^double$/u),
    exceptBefore: /^(?:occupancy|rate|room|queen|king)$/u,
  },
  dispute(2, /^duplicate$/u, /^(?:charges?|payments?|debits?)$/u),
  dispute(
    2,
    /^(?:two|2)$/u,
    /^(?:charges|payments|debits|entries)$/u,
    /^(?:same|one|single|1)$/u,
  ),
  dispute(
    1,
    /^(?:two|2)$/u,
    /^(?:identical|duplicate|unexpected)$/u,
    /^(?:charges|payments|debits|entries)$/u,
  ),
  dispute(3, /^(?:appears?|shows?|posted)$/u, /^twice$/u, /^(?:card|bill|statement)$/u),
  dispute(1, /^double$/u, /^(?:charged|charge|charging|billed)$/u),
  dispute(0, /^(?:overcharg\p{L}*|chargeback)$/u),
  dispute(1, /^unauthori[sz]ed$/u, /^(?:charges?|payments?)$/u),
  dispute(3, /^disput\p{L}*$/u, /^(?:charges?|bill|payment)$/u),
  dispute(2, /^cobr\p{L}*$/u, /^dos$/u, /^veces$/u),
  dispute(
    2,
    /^dos$/u,
    /^(?:cargos|cobros|pagos)$/u,
    /^(?:mism[oa]|únic[oa]|un|una|duplicados)$/u,
  ),
  dispute(0, /^doble$/u, /^(?:cobro|cargo)$/u),
  dispute(0, /^(?:cobro|cargo)$/u, /^(?:doble|duplicado|indebido)$/u),
  dispute(2, /^(?:таксува\p{L}*|удържа\p{L}*|изтеглиха)$/u, /^два$/u, /^пъти$/u),
  dispute(0, /^двойно$/u, /^(?:таксува\p{L}*|плащане)$/u),
  dispute(0, /^надтаксува\p{L}*$/u),
  dispute(
    2,
    /^две$/u,
    /^(?:плащания|такси)$/u,
    /^(?:една|един|едно|същия|същата|същото)$/u,
  ),
  // The guest denies using the service, not the charge. Include the denial
  // inside the match so only a denial before the payment can clear the cue.
  unusedService(
    2,
    /^(?:charged|billed|charge)$/u,
    /^(?:parking|valet|room|service|spa|breakfast|minibar)$/u,
    /^(?:never|not|didn't)$/u,
    /^(?:use|used|book|booked|order|ordered)$/u,
  ),
  unusedService(
    2,
    /^cobr\p{L}*$/u,
    /^(?:aparcamiento|estacionamiento|habitación|servicio|desayuno)$/u,
    /^(?:nunca|no)$/u,
    /^(?:usé|usamos|utilicé|utilizamos|pedí|pedimos)$/u,
  ),
  unusedService(
    3,
    /^(?:взеха|удържаха|таксуваха)$/u,
    /^(?:паркинг\p{L}*|стаята|услуга\p{L}*)$/u,
    /^не$/u,
    /^(?:из)?ползвах(?:ме)?$/u,
  ),
  // An outstanding hold can be contested without the words "charge" or "refund".
  dispute(3, /^still$/u, /^(?:have|holding|kept)$/u, /^deposit$/u),
  dispute(3, /^still$/u, /^waiting$/u, /^deposit$/u),
  dispute(3, /^still$/u, /^hold$/u, /^card$/u),
  dispute(2, /^hold$/u, /^(?:never|not|wasn't|isn't|hasn't)$/u, /^released$/u),
  dispute(3, /^still$/u, /^(?:not|haven't|hasn't)$/u, /^released$/u, /^hold$/u),
  hold(/^deposit$/u, /^(?:pending|held|showing|shows|blocked|unreleased)$/u),
  dispute(0, /^deposit$/u, /^still$/u, /^appears$/u),
  dispute(0, /^(?:fianza|dep[oó]sito)$/u, /^(?:todavía|aún)$/u, /^(?:aparece|figura)$/u),
  dispute(1, /^депозит\p{L}*$/u, /^още$/u, /^(?:вижда|стои)$/u),
  hold(/^(?:fianza|dep[oó]sito)$/u, /^(?:retenid[ao]|bloquead[ao]|pendiente)$/u),
  hold(/^депозит\p{L}*$/u, /^(?:блокиран|задържан|невърнат)\p{L}*$/u),
  // Money the guest says was not returned.
  refund(/^(?:refund\p{L}*|reimburs\p{L}*)$/u),
  refund(/^deposit$/u, /^(?:back|returned|return|refunded)$/u),
  refund(/^money$/u, /^back$/u),
  refund(/^(?:reembols\p{L}*|devoluci[oó]n)$/u),
  refund(/^(?:devol\p{L}*|devuel\p{L}*)$/u, /^(?:fianza|dep[oó]sito|dinero)$/u),
  refund(/^(?:fianza|dep[oó]sito)$/u, /^(?:devol\p{L}*|devuel\p{L}*)$/u),
  refund(/^върна\p{L}*$/u, /^(?:пари\p{L}*|депозит\p{L}*|сума\p{L}*)$/u),
  refund(/^депозит\p{L}*$/u, /^върна\p{L}*$/u),
]
