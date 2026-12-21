// A public draft must neither repeat clinical details nor gloss over harm as
// a routine service issue. Look for an actual injury and emergency treatment
// in the same account. A hazard or a request for accessibility alone is fine.
const INJURY = [
  / (?:my|our|his|her|their) (?:left |right )?(?:arms?|legs?|fingers?|toes?|hands?|feet|foot|head|face|lip|chin|wrist|ankle|elbow|shoulder|knee|heel|nose|eyebrow|ribs?) (?:was|were|got) (?:broken|fractured|cut|burned|burnt|gashed|split|injured) /u,
  / (?:(?:broke|fractured|cut|burned|burnt|gashed|split|injured) (?:my|our|his|her|their|a|an|the)|(?:suffered|sustained|had) (?:a|an) (?:broken|fractured)) (?:left |right )?(?:arms?|legs?|fingers?|toes?|hands?|feet|foot|head|face|lip|chin|wrist|ankle|elbow|shoulder|knee|heel|nose|eyebrow|ribs?) /u,
  / (?:was|were|got) (?:badly |seriously )?(?:injured|burned|hurt) /u,
  / (?:се поряза[хл]?|се нарани[хл]?|(?:поряза|счупи|удари|изгори|разцепи|нарани)[хл]? (?:си )?(?:ръка|крак|пет|длан|пръст|глав|вежд|глезен|коляно|китк|лакът|стъпал)\p{L}*) /u,
  / (?:me|se|nos) (?:corté|cortó|abrí|abrió|rompí|rompió|fracturé|fracturó|quemé|quemó|lesioné|lesionó) (?:el|la|un|una) (?:pie|mano|pierna|brazo|muñeca|dedo|tobillo|ceja|cabeza|cara|rodilla|labio|codo) /u,
]
// An ambulance or ER nearby is not evidence that the guest needed care.
const CARE = [
  / (?:called|summoned|needed|required|sent for|arrived by|taken by) (?:a |an |the )?(?:ambulance|paramedics) /u,
  / (?:ambulance|paramedics) (?:was |were )?(?:called|sent|arrived|treated|took|came|summoned) /u,
  / (?:went|go|taken|took|rushed|sent|admitted|treated|ended up|trip|drove|visit) (?:me |us |him |her |them )?(?:to|at|in) (?:the )?(?:er|emergency (?:department|room)|urgent care|hospital for (?:an )?emergency (?:surgery|care|treatment|operation)) /u,
  / (?:needed|required|received|got|had to get) (?:stitches|[\p{L}\p{N}]+ stitches|emergency (?:treatment|care)) /u,
  / (?:извика\p{L}*|повика\p{L}*|дойде|прати\p{L}*|откара\p{L}* с) (?:линейка(?:та)?|спешн(?:а|ата) помощ) /u,
  / (?:ходим|ходя|ходих\p{L}*|отид\p{L}*|закара\p{L}*|откара\p{L}*|стигна\p{L}*|приеха|сме|бях\p{L}*) (?:до|в) (?:спешното|спешн(?:а|ата) помощ|спешно(?:то)? отделение) /u,
  / (?:зашиха раната|(?:направиха|сложиха|наложиха се) [\p{L}\p{N}]+ шева) /u,
  / (?:llam\p{L}*|pid\p{L}*|vino|llegó|necesit\p{L}*) (?:a |una |la )?ambulancia /u,
  / (?:fui|fuimos|ir|llev\p{L}*|atendieron|dieron puntos|dar puntos) (?:a|en) (?:la |las )?(?:urgencias|sala de emergencias) /u,
  / (?:dieron|pusieron|necesit\p{L}*) (?:puntos|[\p{L}\p{N}]+ puntos) de sutura /u,
]

const ELSEWHERE =
  / (?:back home|before (?:arriving|our stay|this trip)|(?:another|other|previous|last) hotel|movie|main character|in the film|другия хотел|преди да пристигнем|otro hotel|antes de llegar) /u
const PRIOR = / (?:last (?:spring|summer|fall|winter|year)|(?:months|years) ago) /u
const ACCESS = / (?:wheelchair|mobility|accessible|rehab|recovering) /u
const CONDITIONAL =
  / (?:if|could have|might have|would have|nearly|almost|nobody|no one|ако|за малко|никой|si hubiera|casi|nadie) /u
// A hypothetical may govern several coordinated verbs. Do not lose the
// condition between "what if I slipped" and "and broke my arm".
const LEADING_CONDITION = /^ +(?:if|ако|si hubiera) /u
const HYPOTHETICAL = / (?:what if|imagine if|could have|might have|would have) /u
const DENIED_INJURY =
  / (?:did not|didn t|never|not|no|не|nunca) (?:actually |really |си |се |изобщо |realmente )?$/u
const DECLINED =
  / (?:did not|didn t|never|no|without|declined|refused|not to|suggested|debated|considered|не|нямаше|без|sin|nunca) /u

const UNRELATED =
  / for (?:someone else|another guest|an unrelated (?:matter|issue|reason)) /u

// Only separate two clearly different recipients. Someone calling an
// ambulance, driving the guest or accompanying them can be a helper.
const SUBJECT =
  / (?:my |our )?(i|wife|husband|partner|son|daughter|mother|father|brother|sister|friend) (?:also |was )?$/u

// The person with the injury can differ from the actor. "My wife cut my
// hand" identifies me. A caller or companion alone cannot identify a patient.
function patient(before: string, event: string, line: string) {
  if (/ (?:my|me) /u.test(event)) return 'i'
  if (
    / (?:took|sent for|called|summoned|(?:us|him|her|them) (?:to|at|in)) /u.test(event) ||
    / with (?:me|us|him|her|them|my|our) /u.test(line)
  )
    return undefined
  return SUBJECT.exec(before)?.[1]
}

function reportedPatients(line: string, rules: readonly RegExp[], negation: RegExp) {
  const patients: (string | undefined)[] = []
  for (const rule of rules) {
    const event = rule.exec(line)
    if (!event) continue
    const before = line.slice(0, event.index + 1)
    if (CONDITIONAL.test(before) || negation.test(before)) continue
    patients.push(patient(before, event[0], line))
  }
  return patients
}

/** Match the guest's original language, independently of the reply target.
 * The result is a routing decision only. No terms are kept or sent. */
export function reportsEmergencyInjury(
  sentences: readonly { readonly text: string }[],
): boolean {
  const parts = sentences.map(({ text }) => {
    const line =
      ' ' +
      text
        .normalize('NFKC')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
        // A recollection can qualify the date while still reporting an event.
        .replaceAll(/\bif i (?:remember|recall) (?:right|correctly)\b/gu, ' ') +
      ' '
    // Retain original sentence distances. "No ambulance, but I needed stitches"
    // describes two independent decisions within a single sentence.
    // A comparison with another hotel may end before a new incident.
    // Keep the location across a sequence such as "slipped and fell".
    const clauses = line
      .split(/ (?:but|however|pero|но) /u)
      .map((part) => ' ' + part + ' ')
      .filter((part) => !ELSEWHERE.test(part))
      // "So I went" starts a new event. Preserve the negation across
      // "never bled so much that I needed stitches".
      .flatMap((part) =>
        LEADING_CONDITION.test(part) || HYPOTHETICAL.test(part)
          ? [part]
          : part.split(
              / (?:and|so(?= (?:i|we|he|she|they|my|our|staff|the|an?|someone) )|y|por eso|и|така че) /u,
            ),
      )
      .map((part) => ' ' + part + ' ')
    return {
      prior: PRIOR.test(line),
      access: ACCESS.test(line),
      injury: clauses.flatMap((part) => reportedPatients(part, INJURY, DENIED_INJURY)),
      care: clauses.flatMap((part) =>
        UNRELATED.test(part) ? [] : reportedPatients(part, CARE, DECLINED),
      ),
    }
  })
  return parts.some((part, index) => {
    if (part.injury.length === 0) return false
    const nearby = parts.slice(Math.max(0, index - 1), index + 3)
    if (part.prior && nearby.some((item) => item.access)) return false
    const care = nearby.flatMap((item) => item.care)
    return part.injury.some((injured) =>
      care.some(
        (recipient) =>
          injured === undefined || recipient === undefined || recipient === injured,
      ),
    )
  })
}
