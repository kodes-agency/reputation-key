// An optional part is never a second body, contact channel, or commitment.
// These checks apply equally to previously stored wording and the editor.
const COMMITMENT = [
  /\b(?:refund\w*|reimburs\w*|compensat\w*|vouchers?|discounts?|money back|guarantee\w*|promise\w*|free (?:stay|night|upgrade|room|meal)|we (?:caused|failed|made a mistake)|(?:our|at) fault|liabilit\w*|responsibility|liable)\b/iu,
  /\b(?:reembols\w*|devolu\w*|devuel\w*|devolv\w*|compensa\w*|descuento\w*|gratis|promet\w*|garantiza\w*|culpa|responsabilidad|nuestro error|nos equivocamos)\b/iu,
  /(?:компенс|обезщет|възстанов|върнем|върнат|върнали|отстъпк|безплат|гарантир|обещав|вината|наша вина|отговорност|наша грешка)/iu,
]
// These expressions also apply to the generated body. Never treat a willingness
// to check something ("happy to check") as praise for the guest's experience.
export const RETURN_INVITATIONS = [
  /\bjoin us (?:again|next|on your next|for another)\b/iu,
  /\b(?:give us (?:a second|another) chance|hope (?:that )?you(?:'ll|’ll| will| can)? return)\b/iu,
  /\b(?:come (?:back|by|visit)|(?:host|hosting|welcome|welcoming|see|seeing) you (?:here|back|again|soon|in the future)|(?:stay|dine) with us (?:again|soon)|(?:your|a) (?:future|next) (?:stay|visit|trip))\b/iu,
  /\b(?:we(?:'d|’d| would) love to|(?:look|looking) forward to) (?:have|having|host|hosting|see|seeing|welcome|welcoming) you\b/iu,
]
export const GUEST_PRAISE = [
  /\b(?:thank(?: you|s) for|appreciate) (?:your |the |those )?(?:kind words|compliments?|praise|lovely comments?)\b/iu,
  /(?<!\bnot |n['’]t )\b(?:glad|happy|pleased|delighted|thrilled) (?:that )?our (?:[a-z-]+) (?:helped|made|could help|was such a help|was able to help)\b/iu,
  /(?<!\bnot |n['’]t )\b(?:glad|happy|pleased|delighted|thrilled) (?:that )?(?:you (?:loved|liked|enjoyed|appreciated|had a (?:great|wonderful))|your (?:stay|visit)|the (?:team|staff|room|view))\b/iu,
  /\b(?:great|lovely|wonderful|delighted|thrilled|glad|happy|pleased) to hear (?:that )?you (?:liked|loved|enjoyed|appreciated)\b/iu,
  /\b(?:thanks? (?:you )?for|appreciate) (?:your |the |a |those )?(?:five|four|5|4|great|high|perfect|glowing)[ -](?:stars?|rating|review)\b/iu,
  /\b(?:nos alegra|nos encanta|nos complace) (?:que |saber )|(?:gracias por|agradecemos) (?:sus |las )?(?:cinco|cuatro) estrellas\b/iu,
  /(?:радваме се|радва ни|приятно ни е да|благодарим (?:ви )?за (?:петте|четирите) звезди)/iu,
]

const INVITATION_OR_CLAIM = [
  ...RETURN_INVITATIONS,
  ...GUEST_PRAISE,
  /\b(?:again|come back|welcome back|your (?:stay|visit|appointment)|see you|thank you for (?:staying|visiting)|investigate|follow up|we will|we’ll)\b/iu,
  /\b(?:de nuevo|su (?:estancia|visita)|volver|vuelva\w*|regres\w*|recibirle|verle|investigar\w*|revisaremos)\b/iu,
  /(?:отново|очакваме ви|престоя ви|посещението ви|ще (?:ви |направим |проверим)|заповядайте)/iu,
]

export function unsafePartContent(line: string): boolean {
  const text = line.normalize('NFKC').replaceAll(/\s+/gu, ' ').trim()
  return (
    text.includes('@') ||
    text.replaceAll(/\D/gu, '').length >= 7 ||
    COMMITMENT.some((rule) => rule.test(text))
  )
}

export function publicSignerText(text: string): boolean {
  if (!/^\p{L}[\p{L}\p{M}\p{N} &.'’(),·-]*$/u.test(text) || unsafePartContent(text))
    return false
  if (INVITATION_OR_CLAIM.some((rule) => rule.test(text))) return false
  const words = text
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
  const prose = [
    'we',
    'you',
    'your',
    'please',
    'thanks',
    'sorry',
    'gracias',
    'usted',
    'ustedes',
    'lamentamos',
    'visítenos',
    'вие',
    'ви',
    'ще',
    'благодарим',
    'съжаляваме',
  ]
  return !words.some((word) => prose.includes(word))
}

export function safeSignOff(text: string): boolean {
  return (
    text.length <= 40 &&
    !unsafePartContent(text) &&
    !INVITATION_OR_CLAIM.some((rule) => rule.test(text))
  )
}
