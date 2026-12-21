/**
 * The format of the two web-only reply credential keyrings,
 * `REPLY_WEB_HMAC_KEYS` (signs claims and keyed comparisons) and
 * `REPLY_WEB_SEAL_KEYS` (AES-256-GCM sealing). Boot validation (env.ts) and the
 * credential service (reply-web-credential.server.ts) read the same rules here.
 *
 * Each ring is the active-first versioned keyring format of
 * shared/security/versioned-hmac-keyring.ts, held strictly: no whitespace, at
 * most one retained entry, no repeated version and no repeated key.
 */

const ENTRY = /^([a-z][a-z0-9_-]{0,31}):([a-f0-9]{64})$/
const MAX_ENTRIES = 2

const REPLY_WEB_KEY_FIELDS = ['REPLY_WEB_HMAC_KEYS', 'REPLY_WEB_SEAL_KEYS'] as const

export type ReplyWebKeyEntry = Readonly<{ keyId: string; key: string }>

/** The entries, active first, or null when the value breaks any rule. */
export function parseReplyWebKeyring(raw: string): readonly ReplyWebKeyEntry[] | null {
  const parts = raw.split(',')
  if (parts.length > MAX_ENTRIES) return null
  const entries: ReplyWebKeyEntry[] = []
  for (const part of parts) {
    const match = ENTRY.exec(part)
    if (!match) return null
    entries.push(Object.freeze({ keyId: match[1]!, key: match[2]! }))
  }
  const ids = new Set(entries.map((entry) => entry.keyId))
  const keys = new Set(entries.map((entry) => entry.key))
  if (ids.size !== entries.length || keys.size !== entries.length) return null
  return Object.freeze(entries)
}

export const REPLY_WEB_KEYRING_FORMAT =
  'Must be <version>:<64 lowercase hex>[,<version>:<64 lowercase hex>] with distinct versions and keys'

export type ReplyWebKeyProblem = Readonly<{
  field: (typeof REPLY_WEB_KEY_FIELDS)[number]
  message: string
}>

/**
 * Cross-field rules: both rings or neither (absent means the credential paths
 * stay unavailable), no key shared between the rings, and no key copied from
 * any other configured value (a gateway, Google, Guest or other secret).
 * Messages name fields only, never values.
 */
export function replyWebKeyProblems(
  env: Readonly<Record<string, unknown>>,
): readonly ReplyWebKeyProblem[] {
  const hmac = env.REPLY_WEB_HMAC_KEYS
  const seal = env.REPLY_WEB_SEAL_KEYS
  if (hmac === undefined && seal === undefined) return []
  if (hmac === undefined || seal === undefined) {
    return [
      {
        field: hmac === undefined ? 'REPLY_WEB_HMAC_KEYS' : 'REPLY_WEB_SEAL_KEYS',
        message: 'REPLY_WEB_HMAC_KEYS and REPLY_WEB_SEAL_KEYS are configured together',
      },
    ]
  }
  if (typeof hmac !== 'string' || typeof seal !== 'string') return []
  const hmacEntries = parseReplyWebKeyring(hmac)
  const sealEntries = parseReplyWebKeyring(seal)
  if (!hmacEntries || !sealEntries) return []
  const problems: ReplyWebKeyProblem[] = []
  const sealKeys = new Set(sealEntries.map((entry) => entry.key))
  if (hmacEntries.some((entry) => sealKeys.has(entry.key))) {
    problems.push({
      field: 'REPLY_WEB_SEAL_KEYS',
      message: 'REPLY_WEB_SEAL_KEYS must not share a key with REPLY_WEB_HMAC_KEYS',
    })
  }
  const otherValues = Object.entries(env)
    .filter(
      ([name, value]) =>
        typeof value === 'string' &&
        !(REPLY_WEB_KEY_FIELDS as readonly string[]).includes(name),
    )
    .map(([, value]) => (value as string).toLowerCase())
  const reused = (entries: readonly ReplyWebKeyEntry[]) =>
    entries.some((entry) => otherValues.some((value) => value.includes(entry.key)))
  for (const [field, entries] of [
    ['REPLY_WEB_HMAC_KEYS', hmacEntries],
    ['REPLY_WEB_SEAL_KEYS', sealEntries],
  ] as const) {
    if (reused(entries)) {
      problems.push({
        field,
        message: `${field} must not reuse another configured key`,
      })
    }
  }
  return problems
}
