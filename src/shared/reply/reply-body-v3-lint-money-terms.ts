import type { Language } from '#/shared/reply/lint'
import { fold, type Dictionary } from '#/shared/reply/reply-body-v3-lint-match'

/*
 * Money words for `reply-body-lint-v3`, matched on folded text (see
 * reply-body-v3-lint-match.ts). A disputed charge may appear only as the
 * guest's own account; a public reply neither confirms nor denies it and
 * offers no refund. Every entry here is part of REPLY_BODY_V3_LINT_DIGEST.
 */

// A disputed charge, stated by anyone. Negated forms match too: a denial
// settles the dispute as much as a confirmation does.
export const CHARGE_ASSERTIONS: Dictionary = {
  en: [
    'charged twice',
    'charged you twice',
    'charge you twice',
    'charged double',
    'charged two times',
    'charged more than once',
    'charged too much',
    'billed twice',
    'billed double',
    'debited twice',
    'billed two times',
    'charged one time',
    'billed you twice',
    'bill you twice',
    'paid twice',
    'two charges',
    'double charge',
    'double-charge',
    'double charged',
    'double-charged',
    'double billed',
    'double-billed',
    'double billing',
    'double-billing',
    'duplicate charge',
    'duplicate payment',
    'overcharg',
    'extra charge',
    'wrong charge',
    'incorrect charge',
    'charged in error',
    'billing error',
    'billing mistake',
    'charging error',
    // Denials: the charge was single or right.
    'charged once',
    'charged only once',
    'charged you once',
    'charged you only once',
    'only charged',
    'billed once',
    'billed only once',
    'only one charge',
    'single charge',
    'charged correctly',
    'correctly charged',
    'billed correctly',
    'correctly billed',
    'charged properly',
    'charged the correct',
    'charged the right',
  ],
  es: [
    'cobro duplicado',
    'cargo duplicado',
    'pago duplicado',
    'doble cobro',
    'doble cargo',
    'doble pago',
    'cobro dos veces',
    'cobrado dos veces',
    'cobrada dos veces',
    'cobramos dos veces',
    'cobraron dos veces',
    'cobrar dos veces',
    'cobrarle dos veces',
    'cobraba dos veces',
    'cargo dos veces',
    'cargado dos veces',
    'cargamos dos veces',
    'cargaron dos veces',
    'cargar dos veces',
    'pago dos veces',
    'pagado dos veces',
    'pagar dos veces',
    'cobro indebido',
    'cargo indebido',
    'cobro excesivo',
    'cobro de mas',
    'cobrado de mas',
    'cobramos de mas',
    'cobraron de mas',
    'cobro erroneo',
    'cargo erroneo',
    'error de facturacion',
    'error en el cobro',
    'error en el cargo',
    'cobro una vez',
    'cobrado una vez',
    'cobramos una vez',
    'cobro una sola vez',
    'cobrado una sola vez',
    'cobramos una sola vez',
    'un solo cobro',
    'un unico cobro',
    'un solo cargo',
    'un unico cargo',
    'cobrado correctamente',
    'cobramos correctamente',
    'cobro correcto',
    'cobro fue correcto',
    'cargo correcto',
    'cargo fue correcto',
    'importe correcto',
    'importe fue correcto',
  ],
  bg: [
    'двойно таксув',
    'двойното таксув',
    'двукратно таксув',
    'двойно плащане',
    'двойното плащане',
    'двойна такса',
    'двойната такса',
    'пъти таксув',
    'таксувахме ви два пъти',
    'таксуваха ви два пъти',
    'таксуваха ме два пъти',
    'таксувани два пъти',
    'таксували два пъти',
    'таксуван два пъти',
    'таксувана два пъти',
    'платихте два пъти',
    'платили два пъти',
    'платено два пъти',
    'грешно таксув',
    'неправилно таксув',
    'надвзет',
    'надплат',
    'грешка при таксув',
    'грешка в сметката',
    'таксувани веднъж',
    'таксувани сте веднъж',
    'таксувани само веднъж',
    'таксувани сте само веднъж',
    'таксувахме ви веднъж',
    'таксувахме ви само веднъж',
    'само веднъж таксув',
    'еднократно таксув',
    'едно таксуване',
    'правилно таксув',
    'коректно таксув',
    'таксувани правилно',
    'таксувани сте правилно',
    'таксувани коректно',
    'таксувани сте коректно',
  ],
}

// The guest's own account. Verbs are third person (es) or polite second person
// (en, bg) so that "we tell you" never reads as attribution.
export const ATTRIBUTION: Dictionary = {
  en: [
    'you mention',
    'you mentioned',
    'you see$',
    'you saw$',
    'you noticed$',
    'you describe',
    'you described',
    'you report',
    'you reported',
    'you say',
    'you said',
    'you raise',
    'you raised',
    'you note',
    'you write',
    'you wrote',
    'you point out',
    'you pointed out',
    'you tell us',
    'you told us',
    'your report',
    'your mention',
    'your description',
    'your account of',
    'your comment',
    'your concern',
    'your review mentions',
    'your review describes',
    'mentioned in your',
    'described in your',
    'reported in your',
    'raised in your',
    'according to',
  ],
  es: [
    'menciona$',
    'mencionaba$',
    'menciono$',
    'mencionado$',
    'describe$',
    'describio$',
    'descrito$',
    'indica$',
    'indico$',
    'indicado$',
    'comenta$',
    'comento$',
    'comentado$',
    'senala$',
    'senalo$',
    'senalado$',
    'refiere$',
    'refirio$',
    'relata$',
    'explica$',
    'explico$',
    'informa$',
    'informo$',
    'segun$',
    'su comentario',
    'su resena',
    'su mensaje',
    'su relato',
    'su preocupacion',
  ],
  bg: [
    'споменавате',
    'споменахте',
    'описвате',
    'описахте',
    'посочвате',
    'посочихте',
    'споделяте',
    'споделихте',
    'пишете',
    'писахте',
    'отбелязвате',
    'отбелязахте',
    'съобщавате',
    'съобщихте',
    'сигнал',
    'коментара ви',
    'коментарът ви',
    'вашия коментар',
    'притеснението ви',
    'вашето притеснение',
    'според',
  ],
}

// Attributions that open a sentence and may be followed by a comma.
export const ADVERBIAL_ATTRIBUTION: Dictionary = {
  en: ['according to'],
  es: ['segun$'],
  bg: ['според'],
}

// Our own charge: never covered by an attribution.
export const OWN_CHARGES: Dictionary = {
  en: [
    'we charged',
    "we've charged",
    'we have charged',
    'we billed',
    'we have billed',
    "we've billed",
    'we did charge',
    'we did not charge',
    "we didn't charge",
    'we overcharg',
    'we double',
    'we see the',
    'we see two',
    'we can see the',
    'we can see two',
    'our records show',
    'our records confirm',
  ],
  es: ['cobramos', 'cargamos', 'hemos cobrado', 'hemos cargado', 'le cobre$'],
  bg: ['таксувахме', 'сме таксували', 'взехме', 'удържахме', 'начислихме'],
}

// A verdict on the guest's account, in either direction.
export const VERDICTS: Dictionary = {
  en: [
    'correct$',
    'incorrect$',
    'accurate',
    'valid$',
    'authorized$',
    'authorised$',
    'inaccurate',
    'true$',
    'untrue',
    'false$',
    'indeed',
    'in fact',
    'actually',
    'did not happen',
    "didn't happen",
    'never happened',
    'no such',
    'confirmed$',
    'were duplicates',
    'are duplicates',
    'was a duplicate',
    'is a duplicate',
    'only once',
    'charged once',
    'not charged',
    "weren't charged",
    "wasn't charged",
    'never charged',
    'mistaken',
    'misunderst',
  ],
  es: [
    'es cierto',
    'es verdad',
    'correcto$',
    'correcta$',
    'incorrecto$',
    'incorrecta$',
    'falso$',
    'falsa$',
    'efectivamente',
    'en efecto',
    'de hecho',
    'no hubo',
    'no ocurrio',
    'no sucedio',
    'no paso',
    'solo una vez',
    'una sola vez',
    'confirmad',
    'se equivoca',
    'malentendido',
  ],
  bg: [
    'вярно',
    'невярно',
    'верен$',
    'вярна$',
    'неверн',
    'всъщност',
    'не е имало',
    'нямаше',
    'само веднъж',
    'еднократно',
    'потвърд',
    'недоразумение',
    'грешите',
    'бъркате',
  ],
}

type Words = Readonly<Record<Language, ReadonlySet<string>>>
const words = (en: string, es: string, bg: string): Words => ({
  en: new Set(fold(en).split(' ')),
  es: new Set(fold(es).split(' ')),
  bg: new Set(fold(bg).split(' ')),
})

// Words allowed between an attribution and the charge it introduces
// ("your report of a double charge", "menciona que se le cobro dos veces").
export const LEAD_LINKERS = words(
  'a an the of about regarding concerning on for with that you were was had been have being your card possible apparent alleged any review comment message feedback',
  'un una unos unas el la los las lo de del al que se le les me usted ustedes su sus sobre acerca por con en ha han habia haber sido posible supuesto supuesta presunto presunta aparente comentario resena mensaje opinion',
  'за относно на във в че сте били бил била е са ви ни имало възможно възможното предполагаемо предполагаемото евентуално евентуалното отзива отзивът отзив коментара коментар съобщението вашия вашето вашата своя',
)
// The only word that may follow a comma inside a leading attribution.
export const LEAD_COMPLEMENTIZER = words('that', 'que', 'че')

// Words allowed between a charge and the attribution that follows it
// ("the double charge that you describe", "двойното таксуване, което описвате").
export const TRAIL_LINKERS = words(
  'that which you have had your',
  'que usted ustedes nos ha han su sus del el la cual sobre',
  'което която който които за ви сте ни',
)
export const TRAIL_RELATIVE = words(
  'which',
  'que del el la sobre',
  'което която който които за',
)

export const MAX_LEAD_WORDS = 6
export const MAX_TRAIL_WORDS = 3

// Keep the item inside the claim. "Two parking charges you mention" is
// attributed, whereas "you mention parking and we charged your card twice"
// is still the business's own statement. The short item must stay in the
// clause. Do not span punctuation or keep searching beyond the first noun.
export const ITEM_CHARGES =
  /\b(?:(?:charge|charged|billed|debited|paid) [a-z -]{1,32}? (?:twice|two times|double)|(?:two|duplicate) [a-z -]{1,24}? (?:charges?|payments?|debits?)|(?:deposit|charges?|payments?) (?:was not|were not|wasn't|was never|were never|has not been|hasn't been) (?:returned|released|reversed))\b/gu
// The item in "two valet parking charges" cannot extend across the
// guest's words in "two entries you see for one payment".
export const ITEM_BOUNDARY = /\b(?:you|we|that|which|and|or|for|with|on|from|but)\b/u

// Ordinary descriptions of a cancellation fee or complimentary service
// are different from promising to waive it or give something away.
export const US_BILLING_OUTCOMES = [
  /\bwe(?:'ll| will| can| would| would like to|'d like to| are happy to) (?:pay|cover) (?:the |your |that |this |a )?[a-z -]{0,28}\b(?:fees?|charges?|costs?|payments?|bill|deposit)\b/u,
  /\b(?:charges?|fees?|payments?|amount)(?: on your card| you (?:mention|mentioned|describe|described|dispute|disputed))? (?:is|was|were|are) (?:not )?(?:valid|invalid|authori[sz]ed|unauthori[sz]ed|correct|incorrect|accurate|inaccurate)\b/u,
  /\btake care of (?:your|the|that) [a-z -]{0,28}\b(?:fee|bill|charge|payment)\b/u,
  /\b(?:charges?|fees?|payments?|entry|amount|deposit|funds|hold)(?: on your card)? (?:will be|has been|have been|was|were|is being|are being|is|are) (?:already )?(?:reversed|removed|voided|waived|credited|adjusted|returned|released)\b/u,
  /\b(?:comp(?:ed|ing)? (?:your|the|you|a)|(?:offer|give|send|provide) (?:you |you with |you a |a |you with a |an |you an )?complimentary)\b/u,
  /\b(?:(?:take|remove) (?:it|this|that|the [a-z]+) (?:off|from) your (?:bill|folio|invoice)|adjust (?:your|the) (?:bill|folio|invoice))\b/u,
  /\b(?:we(?:'ve| have| will|'ll)? (?:already )?(?:release|released|drop|dropped)) (?:the |your )?[a-z ]{0,24}\b(?:fee|charge|hold|deposit)\b/u,
  /\b(?:will not|won't|will never) be (?:charged|billed)\b/u,
]

/* eslint-disable security/detect-unsafe-regex -- bounded intervening word counts, literal stems and Unicode word edges on a body bounded at 1200 characters */
// A refund, a credit, a reversal or a waived charge. Folded text has no
// accents and no "й" (it folds to "и"), so the patterns spell words that way.
export const REFUND_PROMISES: Readonly<Record<Language, RegExp>> = {
  en: /(?<![\p{L}\p{N}])(?:pay(?:ing)?\s+you\s+back|(?:return|give)\p{L}*\s+(?:you\s+)?(?:\p{L}+\s+){0,2}?(?:money|payment|amount|funds|deposit|fee|cost)|credit(?:ed|ing)?\s+(?:back\s+)?(?:to\s+)?your\s+(?:card|account)|(?:revers|cancel(?!l?ation\b)|void|waiv|remov)\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:charge|fee|cost|payment)|free\s+of\s+charge|at\s+no\s+(?:extra\s+|additional\s+)?(?:cost|charge)|not\s+charge\s+you|cover\s+the\s+cost)(?![\p{L}\p{N}])/u,
  es: /(?<![\p{L}\p{N}])(?:(?:devolv|devuelv|reintegr|restitu|abonar(?:le|emos|amos)|le\s+abonamos)\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:importe|dinero|pago|cobro|cargo|cantidad|precio|coste|costo|noche|estancia|tarifa|suma|monto|diferencia)|(?:importe|dinero|pago|cobro|cargo|cantidad|precio|coste|costo|noche|estancia|tarifa|suma|monto|diferencia)\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:devuelt|reintegrad|restituid|reembolsad)|(?:anul|cancel|retir|elimin|suprim)\p{L}*\s+(?:\p{L}+\s+){0,2}?(?:cobro|cargo|importe|pago)|no\s+(?:se\s+)?le\s+(?:cobrar|cargar)\p{L}*|sin\s+(?:ningun\s+)?(?:coste|costo|cargo)|corre\p{L}*\s+(?:de\s+)?nuestra\s+cuenta|invita\s+la\s+casa)/u,
  bg: /(?<![\p{L}\p{N}])(?:(?:възстанов|върн)\p{L}*\s+(?:\p{L}+\s+)?(?:стоиност|платен|такс|плащан|разход|нощувк|депозит)|(?:стоиност|платен|такс|плащан|разход|нощувк|депозит)\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:възстановен|върнат|анулиран|сторниран)|(?:анулир|сторнир|отмен|премахн|опрост)\p{L}*\s+(?:\p{L}+\s+){0,2}?(?:такс|плащан|сум|сметк|разход)|кредитир|няма\s+да\s+(?:ви\s+)?(?:таксув|начисл|взем)|без\s+(?:допълнително\s+|никакво\s+)?(?:заплащане|такса|доплащане)|за\s+наша\s+сметка)/u,
}
/* eslint-enable security/detect-unsafe-regex */
