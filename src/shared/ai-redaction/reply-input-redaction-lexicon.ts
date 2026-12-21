// The words the reply-input redaction reads as cues, for English, Spanish and
// Bulgarian. They are part of the profile digest (`reply-input-redaction.ts`): a
// change to any list is a new profile and needs its own review. Entries are
// written as people write them; matching compares their skeletons (lower case,
// no accents, Cyrillic in Latin letters), so "Señor", "senor" and "SEÑOR" match.
// A word list is separated by spaces, a phrase list by "|".

type Phrase = readonly string[]

function words(list: string): readonly string[] {
  return Object.freeze(list.split(/\s+/u).filter(Boolean))
}

function phrases(list: string): readonly Phrase[] {
  return Object.freeze(list.split('|').map((phrase) => words(phrase)))
}

/** Abbreviated titles: whatever follows is a name, even in lower case ("dr smith"). */
export const ABBREVIATED_TITLES = phrases(
  'mr|mrs|ms|mx|dr|prof|sr|sra|srta|dra|lic|ing|г н|г жа|г ца|д р|проф|инж|доц',
)

/** Spelled-out titles: only a capitalised word after them is read as a name. */
export const FULL_TITLES = phrases(
  'sir|madam|madame|miss|doctor|professor|don|doña|señor|señora|señorita|doctora|' +
    'господин|госпожа|госпожица|доктор',
)

/**
 * Staff job titles, matched as whole words; a capitalised word after one is a
 * name. Outside privacy mode the caller may keep that name ("Coach Tess").
 */
export const ROLE_WORDS = words(`
  manager owner waiter waitress server host hostess receptionist concierge bartender barman
  barista chef cook housekeeper cleaner maid porter bellboy bellman valet driver guide
  employee clerk attendant therapist masseuse masseur instructor supervisor lifeguard
  technician agent director nurse dentist hygienist mechanic stylist hairdresser barber
  trainer coach sommelier rep representative assistant doorman
  chauffeur butler steward stewardess practitioner tech scheduler coordinator
  gerente encargado encargada dueño dueña propietario propietaria camarero camarera mesero
  mesera recepcionista conserje cocinero cocinera botones mucama limpiadora guía conductor
  conductora chófer empleado empleada directora enfermero enfermera peluquero peluquera
  estilista masajista terapeuta socorrista sumiller anfitrión anfitriona
  administrador administradora jefe jefa técnico técnica vendedor vendedora asesor asesora
  agente monitor monitora asistente coordinador coordinadora
`)

/**
 * Staff job abbreviations, matched as written in capitals, and a role only after
 * a determiner ("Ed, the PA", "our NP Raj"): "Erie, PA" is a state.
 */
export const ROLE_ABBREVIATIONS = words('PA NP')

/**
 * Bulgarian role stems, matched as the start of a word with at most five more
 * letters, so the definite and feminine forms match ("управителят",
 * "сервитьорката").
 */
export const ROLE_STEMS = words(`
  управител сервитьор рецепционист администратор собственик собственичк готвач барман
  камериер домакин служител охранител шофьор екскурзовод портиер пиколо масажист лекар
  фризьор треньор инструктор агент консултант мениджър
`)

/**
 * People words that are not jobs: a capitalised word after one is a name, and it
 * is always masked, since it can name another guest ("this guy Bob").
 */
export const PERSON_WORDS = words(
  'guy lady gentleman colleague chico chica compañero compañera',
)

/** Bulgarian people stems that are not jobs, matched like the role stems ("момчето"). */
export const PERSON_STEMS = words('момче момиче колега колежк')

/**
 * Family and other personal words: a capitalised word right after one, or set off
 * by commas before one ("Nora, my daughter,"), is a name, masked in every mode,
 * when a possessive stands before the word (FAMILY_POSSESSIVES) or a Bulgarian
 * clitic after it. Without one the words name brands, dishes and events ("Papa
 * John’s", "Baby Back Ribs", "Kids Eat Free"). Bulgarian "син" is left out: its
 * skeleton is Spanish "sin" ("without").
 */
export const FAMILY_WORDS = words(`
  daughter daughters son sons husband wife kid kids child children mom mother dad father
  brother brothers sister sisters grandson granddaughter grandkids grandchildren grandma
  grandmother grandpa grandfather niece nephew aunt uncle cousin partner boyfriend
  girlfriend fiance fiancé fiancee fiancée spouse stepson stepdaughter baby toddler teen
  teenager hubby mum mommy momma daddy stepmom stepdad stepmother stepfather granddad
  grandad nana papa twins sis bro granny grandmom grandbaby bestie bff roommate friend
  friends neighbor neighbour coworker ex boy boys girl girls parents grandparents
  hija hijas hijo hijos esposo esposa marido mamá madre papá padre hermano hermana
  hermanos hermanas abuela abuelo abuelita abuelito nieto nieta sobrino sobrina tía tío
  primo prima novio novia prometido prometida pareja bebé niño niña nene nena suegra
  suegro cuñado cuñada padres abuelos
  дъщеря дъщерята сина синът съпруг съпруга съпругът съпругата мъж мъжа мъжът
  жена жената майка майката мама татко баща бащата брат брата братът сестра сестрата
  внук внука внукът внучка внучката баба бабата дядо дядото леля лелята чичо чичото
  братовчед братовчедка годеник годеница приятел приятелят приятелка бебе бебето дете
  детето
`)

/** Personal words of more than one word, read like FAMILY_WORDS ("my other half Dana"). */
export const FAMILY_PHRASES = phrases(
  'significant other|other half|little one|co worker|in laws',
)

/**
 * Personal abbreviations, matched as written in capitals ("My SO Rick", "my BFF
 * Kayla"), so "so" is never one. Unlike a family word written with a capital mid-
 * sentence ("our Baby Shower"), they still introduce a name.
 */
export const FAMILY_ACRONYMS = words('BFF SO')

/** Family words that name a business partner as often as a person: a cue only after "my". */
export const MY_ONLY_FAMILY_WORDS = words('partner')

/** Family words that are also ordinary adjectives: a cue only after "my" or "our" ("my youngest Ava"). */
export const FIRST_PERSON_FAMILY_WORDS = words('youngest oldest eldest')

/** The possessives FIRST_PERSON_FAMILY_WORDS take. */
export const FIRST_PERSON_POSSESSIVES = words('my our')

/**
 * Words that may stand between a possessive and its family word, joined by a
 * hyphen or a space ("my step-mom", "my great-great-grandma", "my oldest son").
 */
export const FAMILY_PREFIXES = words('step great youngest oldest eldest')

/**
 * Possessives that make a family word a name cue ("my daughter Nora", "mis hijos
 * Ana y Pablo", "моята дъщеря Нора"), matched as written: Spanish "mi" and
 * Bulgarian "ми" share a skeleton.
 */
export const FAMILY_POSSESSIVES = words(`
  my our his her their your
  mi mis su sus tu tus nuestro nuestra nuestros nuestras vuestro vuestra vuestros vuestras
  мой моя моят моята моето моите твой твоя твоят твоята твоите негов неговия неговият
  неговата неговите неин нейния нейният нейната нейните наш нашия нашият нашата нашите
  ваш вашия вашият вашата вашите техен техния техният тяхната техните свой своя своят
  своята своите
`)

/**
 * Days, months and holidays: a capitalised run after a family word that holds one
 * is never a name ("my son Black Friday", "my kids Memorial Day weekend", "my
 * boys Cinco de Mayo"). Spanish "julio" and "domingo" are left out: Spanish
 * writes them in lower case, so a capitalised one there is a name.
 */
export const CALENDAR_WORDS = words(`
  monday tuesday wednesday thursday friday saturday sunday january february march april
  may june july august september october november december thanksgiving christmas xmas
  easter halloween hanukkah passover valentine valentines memorial labor labour
  independence veterans presidents year years prom homecoming graduation fourth
  juneteenth kwanzaa diwali ramadan mardi cinco treat
  lunes martes miércoles jueves viernes sábado enero febrero marzo abril mayo junio agosto
  septiembre setiembre octubre noviembre diciembre navidad nochebuena nochevieja pascua
  понеделник вторник сряда четвъртък петък събота неделя януари февруари март април май
  юни юли август септември октомври ноември декември коледа великден
`)

/**
 * Occasions: a capitalised run after a family word that holds one, or that one
 * follows, is never a name ("my kids Spring Break", "my son Pinewood Derby
 * weekend", "my mom Red Hat Society lunch").
 */
export const OCCASION_WORDS = words(`
  day weekend week break night trip shower party lunch dinner brunch breakfast game
`)

/**
 * Verbs after which a capitalised run after a family word is what was given
 * ("got my kids Happy Meals", "bought my son Air Jordans"), unless it is a listed
 * given name or a determiner follows it ("got my son Eli a cake").
 */
export const GIVING_VERBS = words(`
  get gets got getting buy buys bought buying order orders ordered ordering grab grabs
  grabbed grabbing
`)

/**
 * English words that may follow a person's name and are no noun: grammar words,
 * pronouns, auxiliaries, common adverbs and irregular verbs ("my son Eli in", "my
 * wife Maria came"). Outside privacy mode another lower-case word right after a
 * listed name after a family word is a noun, unless it is a verb in -ed or -ing,
 * an adverb in -ly, or a verb in -s where nothing is given ("my daughter Lucy
 * crawls"); the name then names a thing ("my daughter Elsa dress").
 */
export const NAME_FOLLOWING_WORDS = words(`
  and or but nor so yet for to in on at by of with without from into onto about after
  before during over under through around near since until as like than while when who
  whom whose which that where if because though although whether here there too also
  again now then today tonight yesterday tomorrow already still just even only always
  never often sometimes usually really very quite both all either each up down out off
  back away home along inside outside last next this every once twice first finally
  later earlier early late soon age
  i me my mine you your he him his she her it its we us our they them their myself
  himself herself themselves these those the a an some any no another
  is was were are am be been being has have had do does did can could will would shall
  should may might must isn wasn weren aren doesn didn don won hasn hadn couldn wouldn
  shouldn
  came come went go got get took take made make said say saw see ate eat sat ran gave
  give left met paid wore wrote felt feel found kept brought bought thought told sent
  spent held stood slept swam flew grew knew threw chose spoke broke woke rode drank
  sang began fell forgot lost became caught put let drove drew led heard taught meant
  understood sold shook built dealt fed hung stuck struck cut hid bit swore tore
  pick try choose ride swim climb blow sing dance pose
`)

/**
 * What makes the end of a holiday after "’s" or another word ("Valentine’s Day",
 * "New Year’s Eve", "Christmas Eve"); alone after a family word it is a name
 * ("my daughter Eve").
 */
export const HOLIDAY_TAILS = words('day eve')

/**
 * The end of an in-law family word: any word before "-in-law" is family
 * ("mother-in-law"), and a family word before "in law" ("my mother in law").
 */
export const FAMILY_SUFFIX = words('in law')

/** Bulgarian possessive clitics that may stand between a family word and the name ("дъщеря ми Нора"). */
export const FAMILY_CLITICS = words('ми ни ти ви си му ѝ им')

/** Words that may stand between a name and its role ("Carlos, our waiter"). */
export const ROLE_DETERMINERS = words(`
  the our your my his her their a an el la los las nuestro nuestra su mi un una
  нашия нашият нашата вашия вашата
`)

/** Words that join a second name to a name a cue found ("Kim and Lee", "Ana y Pablo"). */
export const NAME_CONJUNCTIONS = words('and or y e o и или')

/**
 * Thanks and praise aimed at a person; only a capitalised word after one is a
 * name. Outside privacy mode the caller may keep that name ("Thank you Maria!").
 */
export const GRATITUDE_CUES = phrases(
  'thanks to|thank you|thanks|thank|shout out to|shoutout to|kudos to|props to|' +
    'gracias a|gracias|agradecer a|agradezco a|agradecemos a|felicidades a|' +
    'felicitaciones a|благодаря на|благодарим на|благодарности на|благодаря|' +
    'поздрави на|браво на',
)

/**
 * The thanks a guest signs off with ("Thanks, Jennifer"): a name after one that
 * ends the review, with no "!" after it, is masked even when staff names are kept.
 */
export const SIGN_OFF_CUES = phrases(
  'thanks|thank you|thank|gracias|благодаря|благодарим',
)

/** What may still follow a sign-off name: kisses and the family ("Jennifer xx", "Jen and family"). */
export const SIGN_OFF_ENDINGS = phrases(
  'x|xx|xxx|xo|xoxo|family|and family|and the family|and kids|and the kids|' +
    'y familia|y la familia|и семейството|и семейство',
)

/** Words before a sign-off's hometown of capitalised words ("Jennifer from Ohio"). */
export const HOMETOWN_LEADS = words('from desde от')

/**
 * Requests and naming words aimed at a person; only a capitalised word after one
 * is a name, in every mode. Spanish "llamada" is also "a call" ("una llamada
 * para reservar").
 */
export const CAPITALISED_NAME_CUES = phrases(
  'ask for|called|llamado|llamada|pregunten por|pregunta por|pregunte por|питайте за',
)

/** Explicit naming phrases: the word after one is a name in any case. */
export const EXPLICIT_NAME_CUES = phrases(
  'named|name is|name was|name s|se llama|se llamaba|de nombre|' +
    'nombre es|nombre era|на име|казва се|се казва|казваше се|името му е|името ѝ е|' +
    'името й е|името му беше|името ѝ беше',
)

/** Words after which a run of at least four digits is contact detail. */
export const CONTACT_CUE_WORDS = words(`
  call phone tel telephone mobile cell whatsapp viber telegram text number sms contact reach
  llame llamar llamen llámame teléfono móvil celular número contacto contactar
  gsm мобилен вайбър контакт
`)

/** Bulgarian contact stems ("номерът", "телефона", "обадете", "звънете"). */
export const CONTACT_CUE_STEMS = words('телефон номер обад звън')

/** Services whose handle follows them ("insta: maria_ph0to"). */
export const SOCIAL_CUE_WORDS = words(`
  instagram insta ig facebook fb tiktok snapchat snap twitter telegram whatsapp viber
  linkedin youtube инстаграм фейсбук тикток
`)

/** Words that may stand between a service and its handle ("my insta is ..."). */
export const SOCIAL_CONNECTORS = words(
  'is handle account user es cuenta usuario е профил профила',
)

/** Spelled-out "@" and "." in a written-out email address, and the endings it may have. */
export const EMAIL_AT_WORDS = words('at arroba маймунка кльомба')
export const EMAIL_DOT_WORDS = words('dot punto точка')
export const EMAIL_TOP_LEVEL_DOMAINS = words(
  'com net org es bg eu co uk info mx ar cl pe us io de fr it edu gov biz me ru',
)

/** Grammar words among the generic words: never a name, not even after a title. */
export const FUNCTION_WORDS = words(`
  the and of a an at by to in on for with was is
  el la los las de del y en un una que por con al
  и на в във с за от по е
`)

/**
 * Words too common to identify anyone: a known identity made only of these is
 * not matched, a part of an identity that is one of these is not matched alone,
 * and none of them is masked as a name after a cue, except a capitalised word
 * that is not a grammar word after a title ("Ms. Park", "Dr. Grand").
 */
export const GENERIC_WORDS = Object.freeze([
  ...FUNCTION_WORDS,
  ...words(`
  inn hotel motel hostel resort spa suites suite apartments apartment rooms house lodge villa
  bar cafe restaurant grill bistro kitchen pub club beach park center centre plaza grand
  royal garden gardens boutique bakery salon clinic dental studio group company co ltd llc
  inc team staff family
  hostal casa restaurante cafetería posada apartamentos playa jardín gran real centro
  clínica grupo familia equipo sl sa
  хотел къща вила ресторант кафе бар механа апартаменти комплекс семеен клиника салон
  студио център оод еоод гранд
`),
])

/**
 * Business nouns that end a titled name ("Dr. Smile Dental"): a capitalised one
 * after the first word of a name that a title introduced is not part of it.
 */
export const TITLED_NAME_STOP_WORDS = words(`
  dental dentistry orthodontics orthodontist clinic grill cafe café bar kitchen pizza diner bakery
  auto plumbing heating electric electrical roofing pest lawn salon spa studio fitness gym vet
  veterinary animal hospital pharmacy market shop store hotel inn motel lodge wash tire tires
  muffler lube car cars cleaners laundry restaurant bistro pub barbershop
  repair
  family medicine medical practice group center centre care health wellness pediatric
  pediatrics dermatology chiropractic eye vision optometry physical therapy urgent
  associates services smiles surgery specialists orthopedics cardiology women
`)

/**
 * Common US given names and short forms (women and men born 1950-2020, common
 * Hispanic names, then common South Asian, Arabic, East Asian and Central
 * American names of US staff), read only in privacy mode: a capitalised one is a
 * name anywhere. The rule reads these, BULGARIAN_GIVEN_NAMES and every
 * AMBIGUOUS_GIVEN_NAMES entry; a name that is an everyday word in some language
 * is listed only there. Month names and two-letter names are in none of them.
 */
export const GIVEN_NAMES = words(`
  aaliyah aaron abby abdul abel abigail abraham adalynn adam adan addie addison adela
  adelaide adelina adeline adolfo adrian adriana adrienne agnes agustin aidan aiden
  aileen aimee aisha alan alana albert alberto alec alejandra alejandro alessandra alex
  alexa alexander alexandra alexia alexis alfonso alfred alfredo ali alice alicia alina
  alisha alison alissa aliyah allan allen allie allison alondra alonso alonzo alvaro
  alvin alyson alyssa amalia amanda amaya amelia amir amos amy ana anahi anastasia
  anderson andre andrea andres andrew andy angela angelica angelina angelo angie anita
  ann anna annabel annabelle anne annette annie annika anthony antoine antoinette anton
  antonia antonio arabella araceli archie ari ariana arianna ariel arlene arnold arnulfo
  arthur arturo asher ashleigh ashley ashlyn athena aubree aubrey audrey austin ava
  avery axel aylin bailey barbara barry bart beatrice beatriz becca becky belinda ben
  benito benjamin bennett benny bernadette bernard bernardo bernice bert bertha bess
  beth bethany beto betsy betty beverly bianca billie billy blaine blair blake blakely
  bobbie bobby bonnie brad bradley brady brandi brandon brantley braxton brayan brayden
  brendan brent brett brian briana brianna bridget brielle brittany brittney brock brody
  brooke bruce bruno bryan bryant bryce bryson byron caden caitlin caitlyn caleb callie
  calvin camden cameron camila camille camilo candace candice carina carl carla
  carlo carlos carly carmela carmen carole caroline carolyn carrie carson carter casey
  cassandra cassidy cassie catalina catherine cathy cecil cecilia cedric celia chad
  charlene charles charlie charlotte chelsea cheryl chester cheyenne chloe chris christa
  christie christina christine christopher christy chuy ciara cindy claire clarence
  clarissa clark claude claudia clayton clifford clint clinton clyde cody colby cole
  colin colleen colton connie connor conrad constance cooper cora corey corinne courtney
  craig cristian cristina cristobal curtis cynthia cyrus daleyza dalia dalton damian
  damien damon dana dani daniel daniela danielle danny dante daphne darius darla
  darlene darnell darrell darren darryl daryl dave david deandre deanna deb debbie
  deborah debra declan delaney delfina delia delilah delores demetrius denise dennis
  denny derek derrick deshawn desiree desmond devin devon dexter diana diane dianne
  diego dixie dominic dominick dominique donald donna donnie donovan dora doreen doris
  dorothy dottie doug douglas duane duncan dustin dwayne dwight dylan easton eddie edgar
  edith edmund edna eduardo edward edwin efrain efren eileen elaine eleanor elena eli
  eliana elias elijah elisa elisabeth elise eliseo eliza elizabeth ellen elliana ellie
  elliot elliott elmer eloise elsa elsie elvira emanuel emersyn emery emilia emiliano
  emilio emily emma emmanuel emmett enrique eric erica erick erik erika erin ernest
  ernesto ernie esteban estela estelle esther ethan ethel eugene eugenia eunice eva evan
  evangeline evelyn everett everly evie ezekiel ezequiel ezra fabian fabiola fay faye
  federico felicia felipe felix fernanda fernando fidel finley finn fiona florence floyd
  forrest fran frances francesca francine francis francisca francisco frankie franklin
  fred freddie freddy frederick frida gabby gabe gabriel gabriela gabriella gabrielle
  gaby gael gail garrett gary gavin geneva genevieve geoffrey george georgia georgina
  gerald geraldine gerardo gerry gertrude gianna gilbert gilberto gina ginny giovanna
  giovanni gisela giselle gladys glenda glenn gonzalo gordon gracie graciela grady
  graham grayson greg gregorio gregory gretchen greyson griffin guadalupe guillermo gus
  gustavo gwen gwendolyn hadley hailey hal haley hallie hank hannah harley harlow harold
  harper harriet harrison harry harvey hattie hayden hayley heath hector heidi helen
  helena henry herbert heriberto herman herminia hernan hilda hillary howard hudson hugh
  hugo humberto ian ignacio ike iker imani imelda imogen ines ingrid irene irma
  irving isaac isabel isabela isabella isabelle isaiah ismael itzel ivan jace jackie
  jackson jacob jacqueline jacquelyn jada jaden jaime jairo jake jalen jamal james jamie
  jana jane janelle janet janette janice janie janine jared jasmin jason jasper javier
  jax jaxon jayce jayden jayla jaylen jazmin jean jeanette jeanne jeannette jeannie jeff
  jeffery jeffrey jen jenn jenna jennie jennifer jenny jeremiah jeremy jermaine jerome
  jerry jess jesse jessica jessie jill jillian jim jimena jimmy joan joanie joann joanna
  joanne joaquin jocelyn jodi jodie jody joe joel joey johanna john johnny jolene jon
  jonah jonas jonathan jordan jordyn jorge jose josefina joseph josephine josh joshua
  josiah josie joyce juan juana juanita jude judith judy julia julian juliana julianna
  julianne julie juliet juliette julius justin justine kaden kai kaitlin kaitlyn kaleb
  kamila karen kari karina karl karla kate katelyn katherine kathleen kathryn kathy
  katie katrina katy kay kayden kayla kaylee keegan keira keisha keith kelley kelli
  kellie kelly kelsey kelvin ken kendall kendra kendrick kennedy kenneth kenny kenzie
  kerry kevin khloe kiara kieran kim kimberly kinsley kira kirk kobe kris krista kristen
  kristi kristie kristin kristina kristine kristy krystal kurt kyle kylie lacey laila
  lalo lamar lana landon lara larissa larry latasha latoya laura lauren laurie lawrence
  layla leah leanne leigh leila leilani lena lenny leona leonard leonardo leonel
  leroy leslie lester leticia lety levi lewis lexi lia liam libby lilah lilian liliana
  lillian lillie lilly lincoln lindsay lindsey lionel liz liza lizbeth lizzie lloyd
  logan lois lola londyn lonnie lora lorena lorenzo loretta lori lorna lorraine lou
  louis louisa louise lucas lucia luciana lucille lucinda lucy luis luisa luke lupe
  lupita luther lydia lyla lynda lynn lynne mabel mack mackenzie maddie maddox madeline
  madelyn madilyn madison mae maggie makayla makenzie malachi malcolm malik mallory
  mandy manny manuel manuela mara marc marcel marcela marcelo marcia marcos marcus marcy
  margaret margarito margie margo margot mari maria mariah mariana mariano maribel
  maricela marie mariela marilyn mario marion marisa marisela marisol marissa maritza
  marjorie marla marlene marley marsha marshall marta martha martin martina marty marvin
  mary maryann mason mateo matias matilda matt matthew mattie maureen maurice mauricio
  maximiliano maxine maxwell maya mayra mckenna mckenzie meg megan meghan mel melanie
  melinda melissa melvin mercedes meredith micaela micah michael michaela michele
  michelle mick mickey miguel mikayla mike mildred millie milo milton mindy minnie
  miranda mireya miriam mitch mitchell moises molly monica monique morgan moses mya
  myles myra myrtle nadia nadine nancy naomi natalia natalie natasha nate nathalie
  nathan nathaniel nayeli neal ned neil nell nellie nelson nestor nevaeh nia nicholas
  nicky nico nicolas nicole nikki noah noel noelle noemi nolan nora norah norman
  octavio ofelia olga oliver olivia omar orlando oscar osvaldo otis owen pablo paco
  paige pam pamela pancho paola parker pascual patricia patricio patrick patsy patti
  patty paul paula paulette paulina pauline payton pedro peggy penelope pepe percy perry
  pete peter peyton phil philip phillip phoebe phyllis pili piper presley preston
  priscilla quincy quinn rachael rachel raelynn rafa rafael ralph ramiro ramon ramona
  randall randy raquel rashad raul raymond reagan reba rebecca rebekah reese reggie
  regina reginald reid remi renata rene renee reuben rex reyna reynaldo rhonda ricardo
  richie rick ricky rigoberto riley robert roberta roberto robyn rochelle rodney rodolfo
  rodrigo rogelio roger roland rolando roman ron ronald ronnie rory rosalie rosalinda
  rosie ross rowan roxanne roy ruben rudy russ russell ruth ryan ryder ryker rylee
  sabrina sadie sally samantha sammy samuel sandra santiago sara sarah sasha saul
  savannah sawyer scarlett scott scotty sean sebastian selena serena sergio seth shana
  shane shania shanice shannon shari sharon shaun shauna shawn shawna sheila shelby
  shelley shelly sheri sherman sherri sherry shirley sid sidney sienna silas silvia
  simon skylar sloane sofia sonia sonja sonny sonya sophia sophie spencer stacey staci
  stacie stacy stan stanley stefan stefanie stella steph stephanie stephen steve steven
  stevie stuart susan susana susie suzanne suzy sydney sylvia tabitha talia tamara tami
  tammy tania tanisha tanner tanya tara tasha tatiana taylor teagan ted teddy tere
  teresa teri terrance terrell terrence terri terry tess tessa thelma theo theodore
  theresa thiago thomas tiana tiffany tim timmy timothy tina tito toby todd tom tommy
  toni tony tonya tori tracey traci tracy travis trent trevor trey trish trisha tristan
  troy trudy tyler tyrone ulises uriel val valentin valentina valeria valerie vance
  vanessa velma vera vernon vero veronica vic vicki vickie vicky victor vince vincent
  vinny virginia vivian viviana wallace walt walter wanda warren waylon wayne wendy wes
  wesley weston whitney wilfredo william willie wilma winston wyatt xavier ximena yadira
  yahir yasmin yesenia yolanda yvette yvonne zach zachary zack zane zara zoe zoey
  alaina amara arya ashlee ayden ayla beau beckett bessie brenda chantal clifton cory
  derick enzo freya jaclyn jaxson jimmie johnnie kaiden kehlani keri kristopher lainey
  luca maeve marian mathew meagan micheal morris nichole nyla rhett richard robbie
  tobias virgil willard
  aarav aditya akash amit anil anjali ananya arjun arun asha ashok deepak divya ganesh
  geeta gita gurpreet hari harpreet isha jaspreet karan kavita kiran krishna lakshmi
  mahesh manoj manpreet meera navneet naveen neha nikhil nikita parth pooja pradeep
  praveen preeti priya rahul raj rajesh rakesh ramesh ravi ritu riya rohan sandeep
  sanjay shilpa shreya siddharth simran sneha srinivas sunil sunita suresh swati tanvi
  varun venkat vijay vikram
  abdullah adnan ahmad ahmed amina anwar ayesha ayman aziz bilal dina fadi faisal farah
  fatima habib hadi hakim hamza hana hassan hiba huda hussain hussein ibrahim imran
  ismail jamil kareem karim khaled khalid lina mahmoud majid mariam maryam mohamed
  mohammad mohammed muhammad mustafa nabil nasser noor osman rami rania rashid reem
  saad saeed salma samir samira tarek tariq usman wael waleed walid yasser youssef
  yusuf zain zainab ziad
  akiko anh emi haruka hiroshi huong hyun jae jin jing jiwon joon keiko kenji khanh lin
  ling linh mei minh minji naoko ngoc phuong takeshi thao trang tuan wei xiao ying yuki
  yuna
  aldo areli arely citlali damaris darwin dayana deysi elva elvia evelin griselda
  isaias isidro jesica johana joselyn josue keila lazaro leidy migdalia misael nidia
  nydia rosalba selvin teodoro wilber xiomara xochitl yajaira yamileth yaritza yesica
  yessenia yuliana yuridia zoraida zulema
  siobhan kwame tremaine krystle thuy marguerite shaniqua tamika lakisha kavya amira akira
`)

/**
 * Common Bulgarian given names and short forms, women's then men's, read like
 * GIVEN_NAMES in privacy mode. Their skeletons also catch Latin spellings
 * ("Nikolay"). Names that are everyday Bulgarian words ("Надежда", "Ясен") are
 * in AMBIGUOUS_GIVEN_NAMES.bg; names whose skeleton is a Spanish word ("Мира",
 * "Рая", "Ива") are left out.
 */
export const BULGARIAN_GIVEN_NAMES = words(`
  мария иванка елена йорданка пенка мариана даниела валентина цветанка снежана виолета
  красимира галина петя росица емилия десислава милена анелия силвия христина станка
  николина радка гергана теодора габриела виктория александра симона михаела ивана
  кристина катерина яна деница полина цветелина зорница невена боряна светлана таня
  татяна ваня вероника веселина нина лиляна людмила магдалена мирела надя нели нора
  пламена райна ралица ренета сашка соня стефка стефани тодорка евгения ева ема ани анна
  антония ася биляна величка вера гинка дарина диана донка ели елица жанета жасмина зоя
  илиана ирина йоана калина камелия катя кремена лидия лора мартина мая моника натали
  наталия неда пепа радостина савина стела тея цвети юлия яница ивелина мими деси гери
  вики лили ина дени албена благовеста веселка гергина димитрина елеонора златка искра
  кети лиана милка миглена огняна радослава стоянка ценка ивета жана цеци кати мони теди
  галя мариела елка генка минка ирена венета веска славка николета ивайла стефи пепи
  ангелина
  георги иван димитър николай петър христо йордан стоян тодор васил атанас александър
  стефан кирил красимир пламен емил борис валентин владимир асен бойко божидар борислав
  венцислав веселин виктор галин даниел делян добромир здравко захари илия йоан калоян
  константин костадин кристиан любомир людмил марин мартин методи милен митко михаил
  младен никола огнян павел пенчо радослав радостин росен светослав свилен симеон славчо
  станимир станислав стамен тихомир траян цветан цветомир мирослав момчил велизар
  владислав евгени филип христиан чавдар янко живко жоро гошо пешо тошо мишо сашо наско
  ники ивайло илиян кольо данчо валери венелин владо бранимир благой боян лъчезар петко
  рангел сергей стойчо тони цанко денис дамян добрин драгомир светлин стилиян теодор
  вълчо герасим генчо иво ивелин крум кристиян лазар любен матей мирчо пейо пенко радко
  самуил цвятко гергин ицо ваньо любо коста антон деян тедо
`)

/**
 * Given names that are everyday words, by the review language. A capitalised one
 * is a name mid-sentence, or at the start of a sentence when a name cue follows it
 * (SENTENCE_START_NAME_CUES), and a lower-case one never is. The English list
 * holds in every language; Spanish and Bulgarian add their own words ("linda",
 * "sana", "сам" is "sam", "сами" "sami", "хана" "hana").
 */
export const AMBIGUOUS_GIVEN_NAMES = Object.freeze({
  en: words(`
  will hope grace joy faith bill mark frank rich art sue rose dawn summer autumn iris
  ivy penny sunny pat rob don drew chase hunter page ray ruby crystal amber ginger olive
  cliff dale glen wade miles gene sandy rusty misty carol holly heather melody destiny
  trinity liberty sterling earl lane reed rocky cash dean max jack guy angel charity
  harmony serenity daisy lily violet hazel jade pearl jasmine willow robin raven ebony
  brandy diamond jewel mercy laurel lyric genesis rosemary dahlia paisley viola marina
  gloria aria nova eden sage wren chance christian bob chuck herb curt rod buddy junior
  clay van basil jay ira earnest grant woody nacho peg kitty barb lance nick precious
  jesus dusty candy sky
`),
  es: words(`
  linda rosa clara blanca alba paz luz esperanza consuelo socorro soledad pilar rosario
  dolores dulce rocio perla paloma estrella celeste marina victoria bella luna ella mia
  nina tierra cristal milagros esmeralda margarita norma alma lila isla sierra julio
  domingo tomas leon armando amado cruz reyes santos sal salvador angel marco leo cesar
  dan lee cara ida lisa sana reina belen
`),
  bg: words(`
  mila rosa kara sam mia rita надежда вяра любов радост слава весела светла бистра румяна
  детелина ясен явор бисер камен румен жени добри краси sami nisha hana
`),
})

/**
 * Words after which a town that is also a given name may be a town ("from
 * Austin"). Any other given name after one is a name ("from Jessica").
 */
export const PLACE_PREPOSITIONS = words(
  'in from near outside around across en desde в във от до',
)

/**
 * Towns and cities that are also given names, read as towns after a place
 * preposition when TOWN_LEADS come before them or TOWN_FOLLOWERS, a state or the
 * end of the sentence after them: US ones and the Bulgarian capital.
 */
export const PLACE_GIVEN_NAMES = words(`
  austin madison jackson charlotte dallas houston denver phoenix savannah raleigh lincoln
  tyler logan eugene florence aurora orlando augusta victoria marion chester clinton troy
  lafayette cheyenne helena paris jordan софия
`)

/** What makes a listed town a town whatever follows it ("in from Austin", "near Madison"). */
export const TOWN_LEADS = phrases('near|in from|близо до')

/** What makes a listed town a town when it follows it ("from Madison to", "the Logan area"). */
export const TOWN_FOLLOWERS = phrases('to|area|and back|до|hasta')

/**
 * The place prepositions after which a town that ends the sentence is a town only
 * after a journey or an origin (TOWN_JOURNEY_WORDS): "We drove up from Austin.",
 * but "Got a call back from Tyler." is a name.
 */
export const ORIGIN_PREPOSITIONS = words('from')

/** Journeys and origins before "from" ("drove", "the drive", "I’m", "originally"). */
export const TOWN_JOURNEY_WORDS = words(`
  drove drive drives driving came come comes coming moved move moving flew fly flying
  flown visiting visited visit visits relocated relocating traveled travelled traveling
  travelling commuted commute commuting trip ride flight journey am are m re originally
  hail hails born raised
`)

/** Words that may stand between a journey and "from" ("drove up from", "came all the way from"). */
export const JOURNEY_PARTICLES = words(
  'up down over out back here there home all the way',
)

/** US states, which make a town before them a town ("from Charlotte, North Carolina"). */
export const US_STATES = phrases(
  'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|' +
    'georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|' +
    'maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|' +
    'nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|' +
    'ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|' +
    'tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming',
)

/** US state codes, matched as written in capitals ("from Austin, TX"). */
export const US_STATE_CODES = words(`
  AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH
  NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY
`)

/**
 * Articles after which a given name is a thing or a place ("the Lincoln office").
 * A possessive is not one of them: "Our Jessica" is a name, "my Mercedes" an
 * accepted over-mask.
 */
export const THING_DETERMINERS = words('the a an un una')

/**
 * What follows an ambiguous given name that starts a sentence when it is a name
 * ("Heather was", "Carol at the desk", "Holly cut", "Ruby and her team", "Rosa
 * nos atendió", "Надежда обслужи"), besides a comma, a possessive and a verb in
 * -ed or -s (-ó in Spanish, -ше in Bulgarian). Without one the word is read as a
 * word ("Will do again", "Hope to come back").
 */
export const SENTENCE_START_NAME_CUES = phrases(
  'was|is|were|has|had|did|does|made|helped|took|gave|explained|answered|called|' +
    'greeted|got|went|always|really|truly|never|at|from|in billing|on the phone|' +
    'and his|and her|and their|cut|came|knew|saw|brought|kept|put|ran|set|told|' +
    'found|felt|left|sent|spent|taught|thought|understood|wrote|said|sat|stood|met|' +
    'led|held|paid|spoke|drew|drove|began|became|caught|chose|heard|lost|meant|rode|' +
    'sold|shook|slept|threw|won|wore|built|bought|dealt|fed|hung|stuck|struck|woke|' +
    'can|could|will|would|should|isn t|wasn t|doesn t|didn t|won t|can t|' +
    'fue|era|estuvo|nos|me|siempre|y su|y sus|беше|ни|ми|винаги|обслужи|помогна|' +
    'прегледа|обясни|посрещна|изпрати|направи|отговори|прие|каза|даде|взе|дойде|' +
    'погрижи|препоръча|лекува|оправи',
)

/**
 * The everyday senses of an ambiguous given name that starts a sentence, read as
 * words unless a verb follows them ("Will never go back", "Bill was higher than
 * quoted"; but "Will never fails to").
 */
export const SENTENCE_START_WORD_SENSES = phrases(
  'will never|will always|will really|will truly|will sometimes|' +
    'bill was higher|bill was lower|bill was more|bill was less|bill was too|' +
    'bill was over|bill was under|bill was reasonable|bill was fair|bill was correct|' +
    'bill was wrong|bill was paid|bill is higher|bill is lower|bill is more|' +
    'bill is less|bill is too|bill is over|bill is under|bill is reasonable|' +
    'bill is fair|bill is correct|bill is wrong|bill is paid',
)

/**
 * Adverbs that may stand, up to two, between a sentence-start name and its verb
 * ("Mark also fixed", "Dawn literally saved"); any lower-case word in -ly is one too.
 */
export const SENTENCE_START_ADVERBS = words(
  'also even just still really always never literally',
)

/**
 * English subject pronouns, matched as written: right after one, a capitalised
 * everyday word that repeats a family member's name is the word ("We Will be
 * back", "I Hope to"), not the name. "You" is left out ("Thank you Will").
 */
export const SUBJECT_PRONOUNS = words('i we they he she it')

/** Words after which a word in -s is a plural noun, not a verb ("Summer days are"). */
export const PLURAL_NOUN_FOLLOWERS = words('are were have and or of')

/**
 * Words after which a given name is part of a place ("San Antonio", "St. Luke's"),
 * unless a capitalised word comes before them ("Elm St. Pam ...").
 */
export const PLACE_PREFIXES = words('saint st san santa santo fort ft mount mt lake port')

/** Words after which a given name is part of a place or an organisation ("Jackson County"). */
export const PLACE_WORDS = words(`
  street st avenue ave road rd drive dr boulevard blvd county city hospital clinic medical
  health healthcare insurance center regional park school college university pharmacy
  dental plaza mall
`)

/** Lower-case Cyrillic to Latin, the Bulgarian streamlined system (plus ё, ы, э, ѝ). */
export const CYRILLIC_TO_LATIN: Readonly<Record<string, string>> = Object.freeze({
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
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
  ь: 'y',
  ю: 'yu',
  я: 'ya',
  ё: 'e',
  ы: 'y',
  э: 'e',
  ѝ: 'i',
})

/**
 * Spelling variants folded together after transliteration, so "Мария" meets
 * "Maria" and "Александър" meets "Aleksandar" and "Alexandar".
 */
export const SKELETON_VARIANTS: readonly (readonly [string, string])[] = Object.freeze([
  ['x', 'ks'],
  ['iya', 'ia'],
  ['iyu', 'iu'],
])
