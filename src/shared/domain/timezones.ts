// Shared timezone list — used by both domain validation (rules.ts)
// and UI components (TimezoneSelect). Lives in shared/domain/ so
// components can import it without violating dependency rules
// (components can only import from shared/ and application/dto/).

// The names Node and Chrome list for 18 zones (CLDR keeps the spelling it
// started with) and the modern IANA name of each. A Debian PostgreSQL ships
// without the old ones and refuses every query that reads one, while every
// runtime and database knows the modern ones. So the app offers and stores the
// modern name and still accepts the old: Chrome reports it, and rows hold it.
const MODERN_NAMES: ReadonlyMap<string, string> = new Map([
  ['Africa/Asmera', 'Africa/Asmara'],
  ['America/Buenos_Aires', 'America/Argentina/Buenos_Aires'],
  ['America/Catamarca', 'America/Argentina/Catamarca'],
  ['America/Cordoba', 'America/Argentina/Cordoba'],
  ['America/Godthab', 'America/Nuuk'],
  ['America/Indianapolis', 'America/Indiana/Indianapolis'],
  ['America/Jujuy', 'America/Argentina/Jujuy'],
  ['America/Louisville', 'America/Kentucky/Louisville'],
  ['America/Mendoza', 'America/Argentina/Mendoza'],
  ['Asia/Calcutta', 'Asia/Kolkata'],
  ['Asia/Katmandu', 'Asia/Kathmandu'],
  ['Asia/Rangoon', 'Asia/Yangon'],
  ['Asia/Saigon', 'Asia/Ho_Chi_Minh'],
  ['Atlantic/Faeroe', 'Atlantic/Faroe'],
  ['Europe/Kiev', 'Europe/Kyiv'],
  ['Pacific/Enderbury', 'Pacific/Kanton'],
  ['Pacific/Ponape', 'Pacific/Pohnpei'],
  ['Pacific/Truk', 'Pacific/Chuuk'],
])

/** The modern name of a zone given under its old one; any other name unchanged. */
export function modernTimezone(timezone: string): string {
  return MODERN_NAMES.get(timezone) ?? timezone
}

const OLD_NAMES: ReadonlyMap<string, string> = new Map(
  [...MODERN_NAMES].map(([old, modern]) => [modern, old]),
)

/** The old name of a zone given under its modern one; most zones have none. */
export function oldTimezone(timezone: string): string | undefined {
  return OLD_NAMES.get(timezone)
}

const REGION_AREAS: ReadonlySet<string> = new Set([
  'Africa',
  'America',
  'Antarctica',
  'Arctic',
  'Asia',
  'Atlantic',
  'Australia',
  'Europe',
  'Indian',
  'Pacific',
])
const PLACE = /^[A-Z][\w+-]*$/

/**
 * A name inside one of IANA's geographic areas, each part capitalised as IANA
 * spells it. Outside them are fixed offsets (`Etc/GMT-3`), abbreviations
 * (`EST`) and old links (`US/Eastern`), which no picker should offer.
 */
function isRegionName(timezone: string): boolean {
  const [area = '', ...places] = timezone.split('/')
  return (
    REGION_AREAS.has(area) &&
    places.length > 0 &&
    places.every((place) => PLACE.test(place))
  )
}

// Safari's runtime also lists every `Etc/GMT±N` offset; Node's and Chrome's
// list none, so the server never accepted one.
const IANA_TIMEZONE_SET: ReadonlySet<string> = new Set([
  ...Intl.supportedValuesOf('timeZone').filter(isRegionName).map(modernTimezone),
  'UTC',
])

/**
 * Canonical timezone catalogue shared by UI, request, domain, and persistence
 * validation. Keeping one runtime-derived set prevents a confirmed import from
 * passing the request boundary and failing later in the Property context.
 */
export const VALID_TIMEZONES: ReadonlyArray<string> = Object.freeze(
  [...IANA_TIMEZONE_SET].sort(),
)

/** A zone of the catalogue, under its modern or its old name. */
export function isValidIanaTimezone(timezone: string): boolean {
  return IANA_TIMEZONE_SET.has(modernTimezone(timezone))
}

/**
 * UTC or a region zone this runtime can resolve, whether or not it is spelled
 * the way this runtime lists it. Runtimes differ in more than the 18 names
 * above: Node lists `America/Coral_Harbour` and resolves `America/Atikokan`,
 * the name IANA gives the same zone. For a value picked in one runtime and
 * checked again in another, such as a browser pick the server validates.
 */
export function isRegionTimezone(timezone: string): boolean {
  if (isValidIanaTimezone(timezone)) return true
  if (!isRegionName(timezone)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return true
  } catch {
    return false
  }
}
