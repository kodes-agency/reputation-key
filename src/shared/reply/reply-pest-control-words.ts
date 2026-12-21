/*
 * The word lists of the pest-control rule (see reply-pest-control): harm, and
 * the plain words a pest sentence may hold. Lower case, as the scenario cue
 * tokenizer reads them.
 */

/**
 * Harm anywhere in the review: a bite or sting, a chemical, a symptom or body
 * part, a doctor, vet or emergency, a person or pet at risk, food or a baby's
 * things, a business closed, or a death. Prefix words cover the inflections.
 */
export const PEST_HARM: readonly RegExp[] = [
  /^(?:bites?|bitten|biting|stung|stings?|stinging|eaten|poison\p{L}*|bait\p{L}*|toxic\p{L}*|chemical\p{L}*|fumes?|pesticide\p{L}*|insecticide\p{L}*|contaminat\p{L}*|chew\p{L}*|died|dead|death|smell\p{L}*|odou?r\p{L}*|stink\p{L}*|stench|rott\p{L}*|urine|feces|faeces)$/u,
  /^(?:sick|ill|illness|rash\p{L}*|hives|welts?|itch\p{L}*|swell\p{L}*|swollen|nause\p{L}*|headaches?|dizz\p{L}*|asthma\p{L}*|breath\p{L}*|cough\p{L}*|allerg\p{L}*|infect\p{L}*|disease\p{L}*|fever\p{L}*|blister\p{L}*|bumps?|blood\p{L}*|bleed\p{L}*|burn\p{L}*|eyes?|skin|throat|lungs?|vomit\p{L}*|throw|hantavirus|salmonella)$/u,
  /^(?:hospital\p{L}*|urgent|er|emergency|ambulance|paramedic\p{L}*|clinic\p{L}*|doctors?|pediatric\p{L}*|medic\p{L}*|vets?|veterinar\p{L}*|health|inspector\p{L}*|closed|closure|shut)$/u,
  /^(?:arsenic|bleach|gas|gassed|gases|fogger\p{L}*|bombs?|threw|puk\p{L}*|migrain\p{L}*|lightheaded|faint\p{L}*|wheez\p{L}*|inhaler\p{L}*|epipens?|911|reek\p{L}*|twins|diners?|patrons?|county|violation\p{L}*|citation\p{L}*|cooler\p{L}*|freezer\p{L}*|sippy|nann(?:y|ies)|babysitter\p{L}*|teen\p{L}*)$/u,
  /^(?:passing|dying|dies|deceased|funeral|euthan\p{L}*|seizures?|convuls\p{L}*|pains?|painful|aches?|aching|sore|sores|sneez\p{L}*|queas\p{L}*|nosebleeds?|drool\p{L}*|shak(?:e|es|ing|y))$/u,
  /^(?:trembl\p{L}*|tremors?|cramp\p{L}*|diarrh\p{L}*|letharg\p{L}*|chok\p{L}*|gagg\p{L}*|tingl\p{L}*|numb|numbness|irritat\p{L}*|inflam\p{L}*|puffy|lumps?|collaps\p{L}*|unconscious\p{L}*|icu|flu)$/u,
  /^(?:stomach\p{L}*|belly|chest|nose|mouth|lips|tongue|face|arms?|legs?|ankles?|neck|fingers?|toes?|body|granny|grannies|nana|nanas|mommy|daddy|aunts?|auntie|uncles?|cousins?|in-laws?|step(?:sons?|daughters?|kids?|child|children|mom|dad|mother|father)|fianc\p{L}*|spouse|seniors?|disabled|wheelchairs?|caregivers?|nurses?|customers?|guests?|residents?|students?)$/u,
  /^(?:kitty|kitties|doggy|doggie|doggies|lizards?|snakes?|turtles?|tortoises?|guinea|ferrets?|geckos?|horses?|aquariums?|terrariums?|cages?|litter|toys?|crates?|bakery|bakeries|deli|delis|caf[eé]s?|bistros?|dining|menus?|cafeterias?|pizzeria\p{L}*|hotels?|motels?|hostels?|airbnb|groceries|grocery|cereal|bread|fruit|meat|snacks?)$/u,
  /^(?:preschool\p{L}*|kindergart\p{L}*|kinder|grader|graders|nursing|cyanide|strychnine|ammonia|mothball\p{L}*|naphthalene|rodenticide\p{L}*|warfarin|boric|lawsuit\p{L}*|lawyers?|attorneys?|sue|sued|suing|police|cops?|firefighters?)$/u,
  /^(?:bab(?:y|ies)|toddlers?|infants?|newborns?|kids?|kiddos?|child\p{L}*|sons?|daughters?|nephews?|nieces?|wife|husband|hubby|girlfriends?|boyfriends?|partners?|roommates?|mom|mum|mother\p{L}*|dad|father\p{L}*|sisters?|brothers?|grand\p{L}*|pregnan\p{L}*|elderly|tenants?|patients?|neighbou?rs?|landlords?)$/u,
  /^(?:dogs?|cats?|pets?|pup|pupp(?:y|ies)|kittens?|fish|goldfish|parrots?|birds?|hamsters?|rabbits?|bunn(?:y|ies)|chickens?)$/u,
  /^(?:food|dishes|plates?|utensils|toothbrush\p{L}*|bottles?|formula|nursery|cribs?|bassinets?|strollers?|playpens?|restaurants?|cafes?|daycares?|schools?)$/u,
  /^(?:mord\p{L}*|muerd\p{L}*|picad\p{L}*|pic(?:ar|aron|ó|an|aban|aduras?|or|azón)|piquetes?|venen\p{L}*|envenen\p{L}*|t[oó]xic\p{L}*|qu[ií]mic\p{L}*|insecticida\p{L}*|pesticida\p{L}*|intoxic\p{L}*|contamin\p{L}*|cebo\p{L}*|muert[oa]s?|muri\p{L}*|olor\p{L}*|sangre)$/u,
  /^(?:beb[eé]s?|niñ\p{L}*|hij[oa]s?|espos[oa]s?|marido|novi[oa]s?|herman[oa]s?|sobrin[oa]s?|familia|mam[aá]|madre|pap[aá]|padre|abuel\p{L}*|niet\p{L}*|embarazad\p{L}*|clientes?|vecin\p{L}*|perr\p{L}*|gat[oa]s?|mascotas?|comida|platos|restaurantes?|guarder[ií]as?|escuelas?|cerrad\p{L}*|clausur\p{L}*)$/u,
  /^(?:nena\p{L}*|desmay\p{L}*|comensal\p{L}*|manchas|brazos|piernas|mare(?:o|ad\p{L}*)|enferm\p{L}*|alerg\p{L}*|sarpullido|ronchas?|granos|comez[oó]n|fiebre|dolor|piel|ojos|ampollas?|n[aá]use\p{L}*|asma|urgencias|emergencias|m[eé]dic\p{L}*|hospital\p{L}*|veterinari\p{L}*)$/u,
  /^(?:fallec\p{L}*|tos|convuls\p{L}*|suegr\p{L}*|cuñad\p{L}*|t[ií][oa]s|prim[oa]s|hu[eé]sped\p{L}*|panader\p{L}*|cafeter\p{L}*|juguetes?|ancian\p{L}*|abogad\p{L}*|demand\p{L}*)$/u,
  /^(?:почин\p{L}*|баб\p{L}*|дяд\p{L}*|кот\p{L}*|болк\p{L}*|световърт\p{L}*|гаден\p{L}*|свекър\p{L}*|свекърв\p{L}*|тъщ\p{L}*|пекарн\p{L}*|кафене\p{L}*|гърд\p{L}*|играчк\p{L}*|адвокат\p{L}*|полици\p{L}*)$/u,
  /^(?:ухап\p{L}*|нахап\p{L}*|хап\p{L}*|отров\p{L}*|токсич\p{L}*|химич\p{L}*|химикал\p{L}*|препарат\p{L}*|примамк\p{L}*|умря\p{L}*|мъртв\p{L}*|миризм\p{L}*|воня\p{L}*|гни\p{L}*|кръв\p{L}*)$/u,
  /^(?:бебе\p{L}*|дете\p{L}*|деца|децата|син|сина|синът|дъщер\p{L}*|съпруг\p{L}*|мъж|мъжът|внук\p{L}*|внуч\p{L}*|баба|дядо|бременн\p{L}*|куче\p{L}*|котк\p{L}*|клиент\p{L}*|съсед\p{L}*|ресторант\p{L}*|детск\p{L}*|училищ\p{L}*|храна\p{L}*|чини\p{L}*|затвор\p{L}*)$/u,
  /^(?:малк(?:ата|ия|ият|ите)|повърн\p{L}*|припадн\p{L}*|гост(?:и|ите|ът|а)|петна|ръц\p{L}*|болн\p{L}*|разболя\p{L}*|обрив\p{L}*|алерг\p{L}*|сърб\p{L}*|лекар\p{L}*|доктор\p{L}*|ветеринар\p{L}*|спешн\p{L}*|линейк\p{L}*|температур\p{L}*|задух\p{L}*|кашл\p{L}*|главобол\p{L}*|пъпк\p{L}*|астма\p{L}*|мехур\p{L}*|очи\p{L}*|кожа\p{L}*)$/u,
]

const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/u))

/** The home, its rooms and furniture, and the service: what a pest-control job is about. */
export const HOME = words(`
  house home homes apartment apt condo place kitchen attic garage basement pantry
  bathroom bathrooms bedroom bedrooms room rooms living laundry crawlspace crawl
  yard backyard lawn garden porch deck patio shed walls wall floors floor ceiling
  cabinets cabinet cupboards cupboard closet closets vents vent roof roofline
  property carpet carpets rug rugs couch sofa furniture mattress mattresses
  sheets curtains dresser
  unit sink doors door windows corner corners whole entire own new
  first second third last next only
  front problem problems issue issues situation infestation appointment
  appointments visit treatment service quote bill experience questions question
  concerns needs expectations stuff time way thing things best money
  mind opinion schedule call calls word
  casa hogar cocina ático garaje sótano despensa baño habitación cuarto jardín
  patio techo paredes pared piso departamento apartamento problema
  къща къщата дом дома апартамент апартамента кухня кухнята таван тавана гараж
  гаража мазе мазето баня банята стая стаята стаите двор двора градина
  градината стени стените под пода проблем проблема
`)

/** Every other word a pest sentence may hold besides pests, work and the home. */
export const PLAIN = words(`
  a an the and or but so then that this these those there here it its it's
  they them their theirs they're they've he him his he's she her hers she's we
  us our ours we're we've i me my i'm i've you your yours you're of in on at to
  for from with by about out up down off over under around through
  after before during within since all each any some no not none
  most much few lot just only also too very really quite pretty such
  even still now never already finally completely totally fully entirely
  quickly fast right well as like what when where how is are was were be been
  being am has have had having do does did done doing will would can could got
  get gets getting go goes going come came coming comes one two three four
  five six seven eight nine ten single couple several both another same
  didn't don't doesn't wasn't weren't isn't aren't haven't hasn't hadn't
  couldn't wouldn't won't can't that's there's who which once per
  away anymore later soon early late until without bit
  visit visits visited service services serviced tech techs technician
  technicians exterminator exterminators crew team company business guy guys
  appointment appointments booked book booking scheduled schedule call called
  calls office quote estimate price priced pricey cost costs fair expensive
  cheap affordable worth money plan quarterly monthly follow followup inspection
  inspections product products traps time times day days week weeks month months
  year years hour hours minute minutes morning afternoon evening night today
  yesterday window weekend monday tuesday wednesday thursday friday saturday
  sunday job work problem problems issue issues situation infestation infested activity
  sign signs nest nests holes hole entry points point gaps gap outside
  anywhere area areas spot spots
  great good excellent amazing awesome fantastic wonderful perfect best better
  friendly nice kind polite professional thorough careful quick efficient prompt
  punctual helpful knowledgeable responsive reliable honest clean cleaner
  spotless neat tidy recommend recommended highly loved love impressed happy
  pleased satisfied glad thanks thank slow rude unprofessional disappointed
  terrible awful bad poor useless waste worse free easy hassle show crime scene
  enjoyed found find showed explained answered arrived worked works working
  make took take checked check followed noticed saw seen see said told hire
  hired used use using found seeing online everything everyone anyone
  nobody someone told needed need needs sent send paid pay full warranty
  guarantee set caught january february march april may june july august
  september october november december
  super courteous respectful patient town control heat life saver
  sighting sightings penny stars star wow yes ok okay number phone email
  account address card cell voicemail voicemails text texts message messages
  calendar inbox contract invoice receipt payment
  el la los las un una unos unas de del en con por para y o e que se nos me mi
  mis su sus nuestro nuestra nuestros nuestras al a lo le les muy ya todo toda
  todos todas más también no ni nunca después antes hoy ayer semana semanas día
  días mes meses hora horas visita visitas servicio técnico técnicos equipo
  empresa rápido rápidamente excelente bueno buena buen gran amable profesional
  recomiendo gracias plaga plagas fue fueron era eran es son está están estaba
  estaban hay había tenemos teníamos tenía tiene uno dos tres primera primer
  segunda vez veces completamente totalmente fin
  и в във на от за с със по до след преди при че се ги го ние те той тя бяха
  беше бе са е има имаше имахме един една едно две два три ден дни деня седмица
  седмици месец посещение посещението техник техникът техника екип екипът
  фирма фирмата всички всичко напълно бързо много отлично отличен
  професионален препоръчвам благодаря вече сега веднъж пъти
`)

/** Service words a possessive may own besides the home: "my number", "our tech". */
export const OWNED_SERVICE = words(`
  tech techs technician technicians guy guys appointment appointments question
  questions concerns needs expectations schedule time money mind opinion call
  calls number phone email account address card cell voicemail voicemails text
  texts message messages calendar inbox contract invoice receipt payment bill
  quote plan treatment treatments service visit visits area problem problems
  issue issues situation infestation experience way word day week weekend rep
  reps representative
  morning afternoon evening night monday tuesday wednesday thursday friday
  saturday sunday
`)

/* Neighbour words that decide whether a harm, kill or presence word counts. */
/** "I am expecting in March", "we're expecting our first". */
export const EXPECTING_NEXT = /^(?:in|our|my|her|twins|soon|due)$/u
/** "I'm due in May": a birth, not a bill. */
export const DUE_NEXT = /^(?:in|soon|date|any)$/u
/** "Scratching noises in the attic" is the pest; "scratching all week" is a person. */
export const SCRATCH = /^scratch\p{L}*$/u
export const SCRATCH_NEXT = /^(?:noises?|sounds?|marks?)$/u
/** "Heard scratching in the attic", "the scratching stopped": a sound, not a person. */
export const HEARD = /^(?:heard|hear|hears|hearing|listen\p{L}*)$/u
export const SCRATCH_SOUND_NEXT =
  /^(?:stopped|stops|ended|is|was|in|from|behind|inside|above)$/u
/** "Great customer service" is the business; "a customer saw one" is a venue. */
export const CUSTOMER = /^customers?$/u
export const CUSTOMER_NEXT = /^(?:service|services|care|support)$/u
/** "Killed them all", "killed it": a kill that names anything else ("it killed Smokey") is harm. */
export const KILL = /^(?:kill|kills|killed|killing)$/u
export const KILL_SKIP =
  /^(?:the|our|my|a|an|all|off|every|last|of|both|those|these|single|remaining)$/u
export const KILL_OBJECT = /^(?:them|it|they|any|some|one|ones|those|everything|all|em)$/u
/** "They killed the mice and we found them all over": dead pests left behind. */
export const LEFT_DEAD = /^(?:found|find|finding|still|left)$/u
export const LEFT_DEAD_WINDOW = 2

/** "We were all home", "with us in the house", while the work was done. */
export const PRESENT =
  /^(?:was|were|is|are|am|stayed|staying|stay|slept|sleeping|sleeps|been|being|sat|sitting|playing|played|crawl\p{L}*|estaba\p{L}*|estuv\p{L}*|беше|бяха|бях|бяхме)$/u
export const PRESENT_PLACE =
  /^(?:home|inside|indoors|there|room|house|bedroom|nursery|casa|adentro|dentro|вкъщи|вътре|там|стаята|къщата)$/u
export const PRESENT_WITH = /^(?:us|me|everyone|everybody|nosotros|нас)$/u
/** Who may be in the house for the work: the crew itself, or the pest. */
export const PRESENT_CREW =
  /^(?:they|he|she|it|techs?|technicians?|crews?|guys?|team|exterminators?)$/u
export const PRESENT_WINDOW = 4
export const TREATING =
  /^(?:spray\p{L}*|treat\p{L}*|fumigat\p{L}*|fog|fogged|fogging|bomb\p{L}*|applied|application|fumig\p{L}*|пръска\p{L}*|обработ\p{L}*|третира\p{L}*)$/u
/** "Now the roaches are in the bedrooms": a pest spread by the work. */
export const NOW = /^(?:now|ahora|сега)$/u
export const NOW_WINDOW = 4

/** "More" is plain only as "no more" or "any more": "more roaches than ever" is not. */
export const MORE = /^(?:no|any)$/u
/** "Every" is plain only before a time or an amount: "every minute", not "every room". */
export const EVERY_AMOUNT =
  /^(?:minute|time|day|week|month|year|visit|penny|cent|dollar|step|question|bit)$/u

/** "Great at his job": the crew's skill, not a workplace. */
export const SKILL =
  /^(?:great|good|best|amazing|excellent|awesome|fantastic|wonderful|brilliant|skilled|expert)$/u
export const SKILL_OWNER = /^(?:his|her)$/u
export const SKILL_JOB = /^(?:job|work|craft|trade)$/u
/** "Infested" brings the pest in unless it is the guest's own state: "was infested". */
export const INFESTED = /^(?:infested|infest|infests)$/u
export const INFESTED_STATE =
  /^(?:was|were|is|are|been|being|be|got|get|gets|getting|badly|heavily|totally|completely|so|really)$/u

/** The work ended the pest: "gone", "got rid of", "took care of". */
export const SUCCESS =
  /^(?:gone|cleared|removed|rid|eliminated|exterminated|killed|wiped|stopped|solved|handled|fixed|care|elimin(?:aron|ó|ado|ados|ada|adas)|desaparec(?:ieron|ió)|extermin(?:aron|ó)|sac(?:aron|ó)|quit(?:aron|ó)|премахн(?:аха|а|ахме)|изчезн(?:аха|а)|унищож(?:иха|и)|изгон(?:иха|и))$/u
/**
 * What leaves the work unsettled in its sentence: a denial ("didn't get rid
 * of"), a wish, plan or report ("need to", "would be gone", "said"), or a
 * time limit ("gone for a week", "until").
 */
export const UNSETTLED: readonly RegExp[] = [
  /^(?:no|not|never|nothing|none|nobody|neither|nor|without|\p{L}+n't|nunca|jamás|ni|nadie|nada|sin|не|никога|нито|никой|нищо|без|нямахме|нямаше)$/u,
  /^(?:need|needs|needed|needing|hope|hopes|hoped|hoping|hopefully|want|wants|wanted|try|tries|tried|trying|will|would|should|could|might|must|going|gonna|supposed|promised?|promises|plan|plans|planned|planning|if|unless|whether|expect\p{L}*|said|says|told|tell|claim\p{L}*|assur\p{L}*|thought|think|guess|seems?|seemed)$/u,
  /^(?:necesit\p{L}*|esper\p{L}*|quer\p{L}*|intent\p{L}*|promet\p{L}*|dij\p{L}*|трябва|надяв\p{L}*|иск\p{L}*|ще|щеше|щяха|обещ\p{L}*|каза\p{L}*|опит\p{L}*)$/u,
  /^(?:until|till|til|briefly|temporar\p{L}*|initially|while|hasta|докато)$/u,
  /^(?:some|most|few|several|half|part|partly|partial\p{L}*|mostly|majority|per|according|algun\p{L}*|mayor\p{L}*|част\p{L}*|някои)$/u,
]
/**
 * Anywhere in the review, the pest back, seen again or short-lived: "came back
 * within a week", "didn't last", "saw 3 more", "needed a second treatment".
 */
export const UNDONE: readonly RegExp[] = [
  /^(?:back|again|still|returned|returning|return|returns|reappear\p{L}*|lasted|lasting|last|second|another|retreat\p{L}*|volvi\p{L}*|regres\p{L}*|todav[ií]a|a[uú]n|otra|segund\p{L}*|върна\p{L}*|пак|отново|още|втор\p{L}*)$/u,
  /^(?:saw|seen|see|sees|seeing|spotted|spotting|sighting|sightings|noticed|notice|found|vi|vimos|visto|видях\p{L}*|видяхме)$/u,
  /^(?:kind|sort|supposedly|apparently|allegedly|fingers|crossed|knock|maybe|probably|nope|nah|new|hired|switched|switching|diy|myself|ourselves|raid|orkin|terminix|other|different|previous)$/u,
]
/** "Gone for a week", "por unos días": the work held only for a while. */
export const FOR_TIME = /^(?:for|por|durante|за)$/u
export const TIME_UNIT =
  /^(?:now|days?|weeks?|months?|hours?|minutes?|nights?|bit|while|d[ií]as?|semanas?|meses|horas?|дни|ден|седмиц\p{L}*|месец\p{L}*|час\p{L}*)$/u
export const FOR_TIME_WINDOW = 3
/** "To get rid of", "to treat": the work wanted, not done. */
export const TO_WORK = /^(?:get|help)$/u
/** A short sentence that only denies: "Not.", "No.", "Not all of them." ("no more" is not). */
export const BARE_DENIAL = /^(?:no|not|nope|nah)$/u
export const BARE_DENIAL_WORDS = 4
export const BARE_DENIAL_NOT = /^(?:more|longer)$/u

/** Each pest's family, so a reply names only the pest the review reports. */
export const PEST_FAMILIES: readonly (readonly [string, RegExp])[] = [
  ['bed bugs', /^(?:bedbugs?|chinches?|дървениц\p{L}*)$/u],
  ['roaches', /^(?:cockroach(?:es)?|roach(?:es)?|cucarachas?|хлебарк\p{L}*)$/u],
  ['rats', /^(?:rats?|ratas?|плъх\p{L}*)$/u],
  ['mice', /^(?:mice|mouse|rat[oó]n|ratones|мишк\p{L}*)$/u],
  ['rodents', /^(?:rodents?|roedor(?:es)?|гризач\p{L}*)$/u],
  ['fleas', /^(?:fleas?|pulgas?|бълх\p{L}*)$/u],
  ['pests', /^(?:pests?|plagas?|вредител\p{L}*)$/u],
  ['ants', /^ants?$/u],
  ['termites', /^termites?$/u],
  ['wasps', /^(?:wasps?|hornets?)$/u],
  ['spiders', /^spiders?$/u],
  ['mosquitoes', /^mosquito(?:es)?$/u],
]
export const BUGS = /^bugs?$/u
