// Word lists for the v3 claims lint (reply-body-v3-lint-claims), each a regular-expression source
// fragment, and every claims pattern compiled from them. The claims module holds the logic and
// the digest, which records each compiled rule.

// "Sorry about the slow check-in", "the hour-long wait" or "we regret the lack of explanation"
// judges what happened, unless the guest's account follows. A compound that only starts with
// the word is no verdict ("the late-night menu"), but a double charge or booking is. Words for
// how the guest felt ("the frustrating experience") stay soft.
const JUDGED_WORDS =
  'slow|long|late|rude|cold|dirty|noisy|loud|broken|wrong|incorrect|poor|bad|unhelpful|unprofessional|confusing|unclear|missing|delayed|double|duplicate|extra|unexpected|surprise|overpriced|inflated|hidden|stale|burnt|burned|undercooked|overcooked|raw|smelly|messy|crowded|cramped|uncomfortable|disorganized|careless|sloppy|rushed|missed|damaged|cracked|scratched|stained|torn|faulty|inaccurate|terrible|awful|horrible|unsafe|slippery|curt|dismissive|unfriendly|lukewarm|soggy|bland|canceled|cancelled|unanswered|unreturned|ignored|tight|thin|chilly|freezing|narrow|short|small|tiny|worn|outdated|sticky|greasy|closed|locked|clogged|leaky|leaking|moldy|dusty|stuffy|drafty|shabby|overbooked|understaffed|inattentive|impatient|condescending|harsh|abrupt|pushy|aggressive|lack\\s+of|[\\p{L}-]{1,30}-(?:long|hours?|minutes?|days?|weeks?)'

// One of our people by role: "the server", "our front desk agent", "a member of our team".
const STAFF =
  '(?:front\\sdesk|(?:staff|team|crew)(?:\\smembers?)?|member\\sof\\s(?:our|the)\\s(?:staff|team|crew)|personnel|employees?|workers?|hosts?|hostess(?:es)?|servers?|waiters?|waitress(?:es)?|waitstaff|bartenders?|baristas?|cashiers?|clerks?|(?<!(?:cleaning|chemical)\\s)agents?|receptionists?|representatives?|reps?|managers?|supervisors?|owners?|nurses?|doctors?|dentists?|hygienists?|assistants?|therapists?|stylists?|barbers?|colorists?|groomers?|trainers?|instructors?|coach(?:es)?|teachers?|guides?|valets?|porters?|concierge|housekeep(?:ers?|ing)|chefs?|cooks?|kitchen|drivers?|couriers?|movers?|installers?|technicians?|techs?|mechanics?|plumbers?|electricians?|exterminators?|inspectors?|contractors?|cleaners?|attendants?|associates?|dispatchers?|coordinators?|advisors?|lifeguards?|security|guards?)(?![\\p{L}])'

// A word that opens another noun phrase, so the verdict is no longer about the subject.
const NEW_PHRASE = '(?:the|a|an|your|our|their|my|his|her|its|this|these|those)\\s'

// Someone the guest had before or elsewhere: "your previous groomer", "the last contractor",
// "another dentist". Only FORMER marks the guest's own third party in a clause ("your previous
// contractor, who never finished").
const FORMER = 'previous|last|old|former|prior'
const OTHER = 'other|another'

// A word between FORMER or OTHER and the role that makes it a time, not a person: "last night's
// server", "the last night shift".
const FORMER_TIME_GAP =
  "[\\p{L}-]*'s|nights?|weeks?|weekends?|times?|visits?|evenings?|mornings?|days?|months?|years?|shifts?"

// A company whose people are not ours: "your DoorDash driver", "the Uber driver", "a Delta
// flight attendant". The lint reads folded, lower-case text, so these are names, not capitals.
const OUTSIDE_BRANDS =
  'doordash|uber|ubereats|lyft|grubhub|postmates|instacart|delta|united|southwest|jetblue|amazon|fedex|ups|usps|dhl|hertz|avis|geico|allstate'

// A role that belongs to someone else's business: "the flight attendant", "the airport staff",
// "the tow truck driver", "the insurance rep". "The airport shuttle driver" may be ours.
const OUTSIDE_TRADES =
  '(?:flight|cabin)\\s(?:attendants?|crew)|(?:airline|airport)\\s(?:staff|agents?|employees?|workers?|crew|personnel|security|reps?|representatives?)|(?:tow(?:\\struck)?|towing(?:\\scompany)?|cab|taxi|rideshare)\\sdrivers?|insurance\\s(?:company\\s)?(?:reps?|representatives?)'

// A place that is not ours: "the staff at the airport", "rude to you at the rental counter".
const OUTSIDE_PLACES =
  'airport|terminal|plane|flight|(?:car\\s)?rental(?:\\scar)?\\s(?:counter|desk)|airline\\s(?:counter|desk)|train\\sstation|bus\\sstation|gas\\sstation|border|customs|dmv'

// A word that may follow a place that ends its phrase: "at the airport were", "at the airport and".
const PLACE_ENDS =
  'and|but|or|when|while|on|in|at|for|to|with|before|after|during|was|were|is|are|had|have|seemed|so|too|really|very|today|yesterday|this|that|last'

// A verb for having used someone before: "the plumber you hired previously".
const USED_BEFORE = 'hired|saw|used|had|went\\sto'

// The weather or nature, and pests: a clause about what they did is no claim against us.
const WEATHER =
  '(?:hail|snow|rain|wind|thunder|ice)?storms?|hail|winds?|rain|floods?|flooding|freeze|ice|snow|lightning|trees?|branch(?:es)?|heat|heat\\s?waves?'
const PESTS =
  'termites?|ants?|mice|mouse|rats?|(?:cock)?roach(?:es)?|bed\\s?bugs?|mosquito(?:e?s)?|wasps?|hornets?|raccoons?|squirrels?'

// What the weather or a pest did to a thing: "the hail that cracked your windshield", "the
// shingles that cracked during the storm". A failure ("the heat that never came on", "the snow
// that was never cleared", "the branch that refused your deposit") is not among them.
const NATURE_ACTS =
  'damaged|cracked|broke|broken|shattered|dented|scratched|chipped|tore|torn|ripped|ruined|destroyed|flooded|soaked|knocked|blew|blown|toppled|downed|uprooted|stained|burned|burnt|scorched|chewed|ate|eaten|stung|bit|bitten|infested|froze|frozen|burst|split|warped|bent|fell|felled|collapsed|snapped'
// A particle after NATURE_ACTS: "blew off your shingles", "chewed up by squirrels".
const NATURE_PARTICLES = 'off|up|down|over|loose|away|out|apart|through|open'
// What the act was done to: "cracked your windshield", "damaged the siding".
const NATURE_OBJECT = 'your|the|a|an|some|part|most|several|both|all|its|his|her|their'
// What the weather or a pest did it with: "during the storm", "by the hail", "from the heat".
const NATURE_CAUSE = 'during|in|from|by|after|under|because\\sof|due\\sto'

// The guest's own travel or third party: "your flight, which was delayed", "your insurer, who
// refused the claim".
const GUEST_TRAVEL =
  'flights?|trains?|connections?|rental\\scars?|insurers?|insurance\\scompany'

// A "who" clause about the guest's own family or party is theirs: "your son, who missed camp".
const PARTY =
  '(?:sons?|daughters?|kids?|children|child|little\\sones?|babies|baby|toddlers?|teens?|teenagers?|wife|husband|partner|spouse|fianc[eé]e?|boyfriend|girlfriend|mom|mother|dad|father|parents?|brothers?|sisters?|grand(?:ma|pa|mother|father|parents?|sons?|daughters?|kids|children)|aunt|uncle|cousins?|niece|nephew|in-laws?|family|guests?|group|party|friends?|colleagues?|coworkers?|dogs?|cats?|pets?|pup|puppy)(?![\\p{L}])'

// How hard or pleasant something was for the guest: "a challenge for you", "not easy for you".
// A state of the place or a verdict on a person ("ready for you", "rude to you") is no feeling.
const GUEST_EASE =
  'easy|easier|simple|simpler|smooth|smoother|convenient|comfortable|enjoyable|pleasant|relaxing|straightforward|seamless|quick|quicker|clear|clearer|difficult|hard|harder|tricky|tough|challenging|stressful|frustrating|confusing|inconvenient|tiring|awkward|overwhelming|disappointing|unpleasant|challenge|hassle|struggle|pain|chore|bother|inconvenience|nuisance|letdown|disappointment|headache|worry'

// Words that judge what happened when they name an item of the offer to check or what a
// relative clause says of it: a failure ("missing"), a verdict on a person ("rude"), the state
// of what was served or of the place ("cold", "dirty") or a plain verdict ("terrible"). A pace
// or a time the guest raised stays allowed ("the slow line", "the late checkout request"), and
// so do an item named for its size or temperature ("the double room", "the cold brew", "the
// cold storage log", "the cold case", "the cold water line", "cold-pressed juice", "the cold
// cuts", "a cold call", "the cold air return", "cold foam", "a cold sore", "cold therapy"), a
// dish, drink or colour named with the word ("sticky toffee pudding", "sticky rice", "dirty
// rice", "a dirty martini", "dirty chai", "cold sesame noodles", "dusty rose", "burnt ends") and
// the weather ("that cold night").
const OFFER_VERDICTS =
  'missing|broken|wrong|incorrect|damaged|faulty|inaccurate|missed|unanswered|unreturned|ignored|canceled|cancelled|delayed|double(?=[\\s-](?:charges?|charged|charging|billed|billing|bookings?|booked|payments?|transactions?)(?![\\p{L}]))|duplicate|hidden|inflated|overpriced|rude|unprofessional|dismissive|condescending|curt|unfriendly|inattentive|pushy|impatient|careless|unhelpful|sloppy|harsh|abrupt|aggressive|cold(?!-|\\s(?:brew|plunge|sores?|therapy|sesame|storage|nights?|weather|snap|front|months|season|cases?|cuts|calls?|laser|foam|water\\s(?:line|supply)|air\\s(?:return|output|intake))(?![\\p{L}]))|dirty(?!\\s(?:rice|martinis?|chai)(?![\\p{L}]))|stale|burnt(?!\\sends(?![\\p{L}]))|burned|undercooked|overcooked|soggy|lukewarm|smelly|moldy|dusty(?!\\srose(?![\\p{L}]))|greasy|sticky(?!\\s(?:toffee|rice|buns?)(?![\\p{L}]))|stained|clogged|leaky|leaking|cracked|scratched|torn|noisy|loud|uncomfortable|unsafe|slippery|messy|terrible|awful|horrible'

// A measured wait: "the hour-long wait", "the two-hour wait", "the forty-minute delay". A
// service named for its length stays allowed ("the one-hour massage", "a same-day appointment").
const MEASURED_WAIT =
  '[\\p{L}-]{1,30}-(?:long|(?:hours?|minutes?|days?|weeks?)\\s(?:waits?|delays?|holds?|lines?|queues?))'

// A harm or a failure a person or a thing did: "yelled at you", "damaged your floor", "hung up on
// you", "never showed up". Any other act names who did the service or what an item was ("the
// coordinator who planned your event", "the deposit that secured your booking", "the driver who
// dropped off your food"), and "rushed over to help you" is no harm.
const HARM_ACTS =
  "yelled|shouted|screamed|swore|cursed|snapped|argued|lied|mocked|berated|belittled|scolded|harassed|threatened|insulted|embarrassed|humiliated|ignored|forgot|lost|misplaced|refused|damaged|broke|scratched|dented|stained|chipped|cracked|tore|ripped|ruined|spilled|spilt|burned|burnt|missed|botched|overcharged|overbilled|shortchanged|double[\\s-]charged|charged\\syou\\s(?:twice|double|extra)|hung\\sup|talked\\sdown|laughed\\sat|(?:mixed|messed)\\sup|(?:cut|brushed)\\syou\\soff|turned\\syou\\saway|(?:kicked|threw)\\syou\\sout|left\\syou\\s(?:waiting|standing|sitting|stranded|on\\shold)|kept\\syou\\swaiting|rushed(?!\\s(?:to|over|out|back|in|off|around)(?![\\p{L}]))|failed|never(?!\\s(?:happens?|occurs?|again)(?![\\p{L}]))|(?:did\\snot|didn't)(?!\\s(?:quite\\s)?(?:go\\sas|feel|meet\\syour|live\\sup\\sto\\syour|work\\sout|turn\\sout|end\\sthe\\sway)(?![\\p{L}]))|(?:wasn't|weren't)(?!\\s(?:quite\\s)?(?:what\\syou\\s(?:hoped|expected|wanted|were)|how\\syou|as\\syou|up\\sto\\syour)(?![\\p{L}]))"
// The same harm said of what was done to an item: "the package that was lost".
const HARM_DONE =
  '(?:was|were|got)\\s(?:never|lost|forgotten|misplaced|stolen|ruined|spilled|overcharged|double[\\s-]charged|(?:mixed|messed)\\sup)'

// The effect on the guest, not what happened: "which affected your evening", "which left you
// frustrated", "which kept you from enjoying your evening", "anything that made you feel
// unwelcome", "which made it hard to rest".
const GUEST_EFFECTS =
  '(?:affected|impacted|disrupted)\\s(?:you|your)|left\\syou\\s(?:feeling|frustrated|disappointed|upset|unhappy|annoyed|stressed|worried|uneasy|uncomfortable|dissatisfied|unsatisfied|confused|underwhelmed|let\\sdown)|kept\\syou\\sfrom|got\\sin\\sthe\\sway|made\\syou\\sfeel|made\\sit\\s(?:hard|harder|difficult|tough)|caught\\syou\\soff\\sguard|took\\syou\\sby\\ssurprise'

// The effect on the guest and our own follow-up stay allowed after the account ("which affected
// your evening", "which was shared with our manager", "which our manager reviewed"), and so does
// the guest's own occasion ("since it was your anniversary").
const FOLLOW_UPS =
  '(?:(?:was|were)\\s)?(?:shared|reviewed|passed|forwarded|discussed|noted|logged|flagged|received)|(?:was|were)\\syour'
// Our own standard: "which wasn't up to the standard we set", "was not up to our standards".
const OWN_STANDARD = 'up\\sto\\s(?:the|our)\\s(?:standards?|level|mark|quality)'

// An item judged by one of JUDGED_WORDS: "the slow check-in", "the hour-long wait".
const JUDGED_ITEM = `(?:the|your|our)\\s+(?:(?:very|so|really)\\s)?(?:double-(?:charges?|charged|charging|billed|billing|bookings?|booked)(?![\\p{L}])|(?:${JUDGED_WORDS})(?![\\p{L}-]))`
export const JUDGED_PROBLEM = new RegExp(`^(?:about|for)\\s+${JUDGED_ITEM}`, 'u')
// "We regret" takes the item directly; "sorry the late checkout fee has caused you concern" does not.
export const REGRET_JUDGED = new RegExp(`^${JUDGED_ITEM}`, 'u')
// "the rude server", "the unprofessional front desk staff".
export const STAFF_HEAD = new RegExp(
  `^\\s(?:(?!${NEW_PHRASE}|(?:with|to|toward|towards|at|for|from|by|of|about|on|in|and|or)\\s)[\\p{L}-]+\\s)?${STAFF}`,
  'u',
)
// "our host was", "the staff member who was so" before the verdict: our person is its subject.
export const STAFF_SUBJECT = new RegExp(
  `^(?:that\\s)?(?:(?:the|our|your|a|an|one\\sof\\sour|some\\sof\\sour)\\s)?(?:(?!${NEW_PHRASE})[\\p{L}-]+\\s){0,2}?${STAFF}(?:\\s(?:at|on|in|from|behind)\\s(?:the|our)\\s[\\p{L}-]+)?\\s(?:(?!${NEW_PHRASE})[\\p{L}']+\\s){0,4}$`,
  'u',
)
// "that she was rude": a pronoun opening the account counts only with a verdict on a person.
export const PRONOUN_SUBJECT = new RegExp(
  `^(?:that\\s)?(?:he|she|they)\\s(?:(?!${NEW_PHRASE})[\\p{L}']+\\s){0,3}$`,
  'u',
)
// "your son, who missed camp": a clause about the guest's own family or party (PARTY).
export const PARTY_WHO = new RegExp(
  `((?<![\\p{L}])your\\s(?:[\\p{L}-]+\\s){0,2}?${PARTY},?\\s)who\\s[^,.;!?]*`,
  'gu',
)
// The guest's own sense of the issue: "the wait felt long to you", "your wait felt longer than
// you'd like", "the parking was a challenge for you", "wasn't easier for you", "longer than you
// hoped", "wasn't what you expected", and right after a negation "wasn't the relaxing getaway
// you hoped for" or "didn't end the way you wanted" ("didn't bring the side you wanted" still
// states what happened).
export const FELT_ACCOUNT = new RegExp(
  `(?<![\\p{L}])(?:(?<=n't\\s|not\\s)(?:(?:quite|really|exactly)\\s)?(?:(?:(?:feel|seem|look|feel\\slike|seem\\slike|look\\slike)\\s|)(?:the|a|an)\\s[\\p{L}'\\s-]{0,40}?(?<![\\p{L}'-])you\\s(?:hoped\\sfor|wanted|were\\s(?:looking|hoping)\\sfor|planned|expected)|[\\p{L}\\s]{0,30}?(?<![\\p{L}])the\\sway\\syou\\s(?:wanted|hoped|expected|planned))|you\\sfelt|(?:felt|seemed)\\s[^.!?;]{0,40}?(?<![\\p{L}])(?:(?:to|for)\\syou|than\\syou(?:'d|\\swould)\\slike)|(?:was|were)(?:n't|\\snot)?\\s(?:(?:not|so|too|very|really|quite|any|as|much|more|less|a\\sbit|a\\slittle)\\s){0,2}(?:(?:a|an)\\s)?(?:${GUEST_EASE})\\s(?:for|to)\\syou|than\\syou(?:'d|\\swould|\\shad)?\\s(?:hoped|expected|wanted|like|liked|planned|anticipated)|what\\syou\\s(?:expected|hoped|wanted|were\\s(?:hoping|expecting)|had\\s(?:hoped|in\\smind)))(?![\\p{L}])`,
  'u',
)
// An offer to check "what happened with your unanswered emails", "the rude server", "the
// server's rude comment", "the overcharge" or "the two-hour wait" states the claim as fact,
// like "why nobody called". So do a comparison and an observation (COMPARED, OBSERVED).
export const OFFER_FAILURE = new RegExp(
  `^(?:(?:the|your|our)\\s+|(?:the|your|our)\\s+\\p{L}+'s\\s+)(?:(?:very|so|really)\\s)?(?:${OFFER_VERDICTS}|overcharg(?:e|es|ing)|lack\\s+of|${MEASURED_WAIT})(?![\\p{L}])`,
  'u',
)
// An intensifier before a verdict ("extremely rude", "too pushy") is dropped before the checks,
// so "the server who was extremely rude" reads as "the server who was rude".
export const VERDICT_INTENSIFIER = new RegExp(
  `(?<![\\p{L}])(?:too|\\p{L}{2,}ly)\\s(?=(?:${OFFER_VERDICTS})(?![\\p{L}]))`,
  'gu',
)
// "look into how rude our server was" judges like "the rude server"; "how cold the patio gets"
// does not say what it was.
export const OFFER_HOW = new RegExp(
  `(?<![\\p{L}])how\\s(?:(?:very|so|really)\\s)?(?:${OFFER_VERDICTS})(?![\\p{L}])[^.!?;]{0,40}?(?<![\\p{L}])(?:was|were)(?![\\p{L}])`,
  'u',
)
// A relative clause in an offer or an apology item is a claim only when it holds a harm or a
// failure, after at most one adverb, or a verdict: "the server who was rude to you", "our server
// who ignored your table", "the order that never arrived", "the server who accidentally spilled
// wine on you". Every other clause passes ("the staff who were on duty", "the meal that wasn't
// what you hoped for").
export const OFFER_RELATIVE = new RegExp(
  `(?<![\\p{L}])(?:who|which|that)\\s(?:\\p{L}{2,}ly\\s|also\\s|then\\s|just\\s|even\\s|still\\s|)(?:(?:was|were|seemed|looked|got|came\\sout|turned\\sout)\\s(?:(?:very|so|really|quite)\\s)?(?:${OFFER_VERDICTS})|${HARM_DONE}|${HARM_ACTS})(?![\\p{L}])`,
  'u',
)
// Any past or past-modal verb restates the claim. A feeling, a neutral happening and the
// business's own standard stay allowed ("which frustrated you", "which came up", "which was not
// the welcome we want", "which wasn't up to our standards", "which wasn't what you expected",
// "which would have been frustrating").
export const RESTATED_VERB = new RegExp(
  `^(?!(?:happened|occurred|arose|came\\s+up|took\\s+place|disappointed|frustrated|bothered|worried|annoyed|concerned|stressed|inconvenienced|${GUEST_EFFECTS}|${FOLLOW_UPS})(?![\\p{L}]))(?:was|were|wasn't|weren't|had|did\\snot|didn't|came|got|kept|took|went|ran|broke|stopped|failed|forgot|ignored|left|looked|seemed|ended\\sup|turned\\sout|made|meant|cost|sent|fell|gave|brought|told|lost|cut|spent|sat|caught|held|knew|said|\\p{L}{2,}(?<!e)ed|(?:should|could|would)(?:n't|\\snot)?\\shave)(?![\\p{L}])(?!(?<=n't)\\s(?:the|what|how|a|${OWN_STANDARD})(?![\\p{L}]))(?!\\s(?:been\\s)?(?:not\\s(?:the|what|how|a|${OWN_STANDARD})|(?:(?:so|very|really|understandably)\\s)?(?:frustrating|disappointing|upsetting|stressful|unpleasant|inconvenient)|a\\s(?:hassle|letdown|disappointment))(?![\\p{L}]))`,
  'u',
)
// A word that says what happened rather than what it did to the guest: a verdict ("cold"), a
// time ("late", "too early"), "you" as the one acted on ("made you late") or a judged outcome.
export const CLAIM_WORD = new RegExp(
  `(?<![\\p{L}])(?:you|too|late|early|ready|arrive|arrived|show|showed|left|behind|never|being|forgot|forgotten|lost|ignored|refused|overlooked|dropped|spilled|skipped|missed|wrong|slow|slower|crowded|cramped|bland|raw|chaotic|unclean|filthy|inedible|disaster|mess|nightmare|failure|mistake|error|fiasco|${OFFER_VERDICTS})(?![\\p{L}])`,
  'u',
)
// Someone who is not one of our people (staffVerdict): a former or other provider ("your previous
// groomer", "the last contractor"), a brand or an outside trade ("your DoorDash driver", "the
// flight attendant", "the insurance rep"), or one the guest used before or elsewhere ("the plumber
// you hired previously", "the groomers elsewhere").
export const OUTSIDE_STAFF = new RegExp(
  `(?<![\\p{L}])(?:(?:(?:${FORMER}|${OTHER})\\s(?:(?!(?:${FORMER_TIME_GAP})\\s)[\\p{L}-]+\\s)?|(?:${OUTSIDE_BRANDS})\\s(?:[\\p{L}-]+\\s)?)${STAFF}|(?:${OUTSIDE_TRADES})(?![\\p{L}])|${STAFF}\\s(?:(?:that|who|whom)\\s)?you\\s(?:${USED_BEFORE})\\s(?:before|previously)(?![\\p{L}])|${STAFF}\\s(?:[\\p{L}'-]+\\s){0,3}?elsewhere(?![\\p{L}]))`,
  'u',
)
// A place that is not ours anywhere in the clause: "the staff at the airport", "rude to you at the
// rental counter". The place must end its phrase: "at the airport location" may be ours.
export const OUTSIDE_PLACE = new RegExp(
  `(?<![\\p{L}])(?:at|in|on|from|behind|near|by)\\s(?:the|an?)\\s(?:${OUTSIDE_PLACES})(?=$|[,.;!?)]|\\s(?:${PLACE_ENDS})(?![\\p{L}]))`,
  'u',
)
// "our" before the verdict, or a place of ours after it ("at our front desk"), keeps them ours.
export const OURS = /(?<![\p{L}])our(?![\p{L}])/u
export const OUR_PLACE = /(?<![\p{L}])(?:at|in|on|from|behind|near|by)\sour(?![\p{L}])/u
// A clause about the weather or a pest harming a thing ("the storm that damaged your roof", "the
// hail that cracked your windshield") or about the guest's own travel or third party ("your
// flight, which was delayed", "your insurer, who refused the claim", "your previous contractor,
// who never finished") says nothing of us. It runs to the next punctuation, "and" or "but"; one
// that names us (NAMES_US) stays. A failure ("the heat that never came on", "the snow that was
// never cleared") is no act of the weather.
export const OUTSIDE_WHO = new RegExp(
  `((?<![\\p{L}])(?:(?:${WEATHER}|${PESTS}),?\\s(?=(?:that|which)\\s(?:\\p{L}{2,}ly\\s)?(?:${NATURE_ACTS})\\s(?:(?:${NATURE_PARTICLES})\\s)?(?:${NATURE_OBJECT})(?![\\p{L}]))|your\\s(?:[\\p{L}-]+\\s){0,2}?(?:${GUEST_TRAVEL}),?\\s|your\\s(?:${FORMER})\\s(?:[\\p{L}-]+\\s)?${STAFF},?\\s))(?:who|that|which)\\s[^,.;!?]*?(?=[,.;!?]|\\s(?:and|but)\\s|$)`,
  'gu',
)
// "the shingles that cracked during the storm", "the siding that was damaged by the hail": the
// weather or a pest did it.
export const NATURE_CAUSED = new RegExp(
  `(?<![\\p{L}])(?:that|which)\\s(?:(?:was|were|got|had\\sbeen|has\\sbeen|have\\sbeen)\\s)?(?:\\p{L}{2,}ly\\s)?(?:${NATURE_ACTS})\\s(?:(?:${NATURE_PARTICLES})\\s)?(?:${NATURE_CAUSE})\\s(?:(?!(?:our|we|us)\\s)[\\p{L}'-]+\\s){0,3}?(?:${WEATHER}|${PESTS})(?![\\p{L}])`,
  'gu',
)
export const NAMES_US = /(?<![\p{L}])(?:our|we|us)(?![\p{L}])/u
// After the weather or a pest, a cause of ours in the same clause keeps the clause: "scratched in
// the rain by our valet", "broke off during the storm when our crew leaned a ladder on it", "after
// the valet left your top down", "because we skipped the sealant". "Before our crew could get
// there" names no cause.
export const CAUSED_BY_US = new RegExp(
  `(?<![\\p{L}])(?:by|because|when|after|since|while|as)\\s(?:[\\p{L}'-]+\\s){0,2}?(?:(?:our|we|us)(?![\\p{L}])|(?:the|a|an|your)\\s(?:[\\p{L}-]+\\s)?${STAFF})`,
  'u',
)

// After an account, a detail ("for an unopened minibar"), a comparison ("compared with the four
// days quoted") or, after "you say …", the noun before it ("the rattling AC") is outside the
// account. A verdict there, or a comparison with a commitment of ours (COMMITTED), states the
// detail as fact, unless the guest's own account or expectation follows (OWN_EXPECTATION). A
// substitution against what the guest ordered ("instead of the cranberry ones") is their side.
export const DETAIL_LEAD = /^\s+(?:for|on|from|at|in|with|over|during|of|after)\s/u
export const DETAIL_END = /[,.;:!?]|\s(?:and|but|or|who|while|when)\s/u
// A verdict on the charge or the service, not the condition being serviced ("the cracked crown").
export const DETAIL_VERDICT =
  /(?<![\p{L}])(?:never|wrong|incorrect|duplicate|double(?=[\s-](?:charges?|billed|bookings?))|hidden|inflated|overpriced|ignored|un(?:opened|used|ordered|authori[sz]ed|requested|disclosed|announced|mentioned|delivered|received|approved|signed|scheduled|answered|returned|finished|completed|fixed|repaired|resolved|cleaned)|rattling|buzzing|banging|clanking|squeaking|squealing|grinding|dripping|flickering|sputtering|hissing|beeping)(?![\p{L}])/u
export const COMPARED_AFTER =
  /^\s*,?\s*(?:compared\s+(?:with|to)|as\s+opposed\s+to|versus|vs\.?|rather\s+than|instead\s+of)\s/u
export const COMMITTED =
  /(?<![\p{L}])(?:quoted|promised|estimated|advertised|posted|guaranteed|agreed|confirmed|scheduled|stated|quotes?|estimates?|promises?|online|website)(?![\p{L}])/u
export const SAY_ACCOUNT =
  /(?<![\p{L}])you\s+(?:say|said|report|reported|tell\s+us|told\s+us|feel|felt)\s+(?=[\p{L}])/u
export const OWN_EXPECTATION =
  /^(?:what|(?:(?:the|your|a|an)\s)?(?:(?:registration|security|rental|booking|room|class|initial|first|second)\s)?(?:deposit|payment|refund|fee|charge|return|amount|balance|credit|money))\syou\s+(?:expected|were\s+expecting|hoped\s+for|were\s+hoping\s+for)(?:\sback|\sto\s(?:get|receive)|\sto\s(?:get|receive)\sback)?[.!?]?$/u
export const SHORT_DETAIL =
  /^\s+(?:for|on|from|at|in|with|over|during)\s[^,.;!?]{1,40}?(?=,|\swith\s(?:the|our|your)\s)/u
export const REPORTED_QUOTE =
  /^(?:the\s)?(?:quote|estimate|price)\sin\syour\s(?:review|note|message)$/u
export const ATTRIBUTION_END =
  /^,?\s*with\s+[^,.;:!?]+\sas\syou\s(?:describe|described|mention|mentioned|say|said|note|noted|report|reported)[.!?]?$/u
// Only the subject of the question is attributed, never an unrelated verdict.
export const QUESTIONED_ITEM =
  /^(?:the|your|a|an)\s(?:(?:minibar|amenity|parking|service|room|booking|cleaning)\s)?(?:charges?|fees?|payment|deposit|bill|amount)\syou\squestion(?:ed)?[.!?]?$/u

// The noun an item is about, after a possessive or a word for which visit it was: "your dog's
// visit", "your recent stay", "the first night".
export const SOFT_HEAD =
  /^(?:the|your|our)\s+(?:[\p{L}-]{1,30}'s\s|recent\s|last\s|first\s|whole\s|entire\s|latest\s|previous\s|special\s|)(\p{L}+)/u
export const FOLLOWING_CLAUSE = /\b(?:and|but|or|which|who)\b/u
