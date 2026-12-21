// A contact or signature as the admin types it, and the plain-language reasons a
// value is refused. The shared schema stays the only rule. This file only names faults.
import type { z } from 'zod/v4'
import {
  SCENARIO_LANGUAGES,
  detailValuesSchema,
  type DetailValues,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import type { DetailKind, ScenarioLanguage } from './reply-details-words'

export type LanguageDraft = Readonly<{
  contact: string
  name: string
  title: string
  team: string
}>
export type DetailDraft = Readonly<{
  kind: DetailKind
  label: string
  forms: Readonly<Partial<Record<ScenarioLanguage, LanguageDraft>>>
}>
/** Keys are `label`, `forms`, `forms.<language>.<contact|signer|name|title|team>`, `confirm`. */
export type DraftErrors = Readonly<Record<string, string>>
export type DraftCheck =
  | Readonly<{ status: 'valid'; values: DetailValues }>
  | Readonly<{ status: 'invalid'; errors: DraftErrors }>

export const SIGNER_PARTS = ['name', 'title', 'team'] as const
type SignerPart = (typeof SIGNER_PARTS)[number]

export const BLANK_LANGUAGE: LanguageDraft = {
  contact: '',
  name: '',
  title: '',
  team: '',
}

export function emptyDraft(kind: DetailKind): DetailDraft {
  return { kind, label: '', forms: { all: BLANK_LANGUAGE } }
}

export function draftFromDetail(detail: VoiceDetail): DetailDraft {
  const forms = SCENARIO_LANGUAGES.flatMap(
    (language): [ScenarioLanguage, LanguageDraft][] => {
      if (detail.kind === 'contact') {
        const contact = detail.forms[language]
        return contact === undefined ? [] : [[language, { ...BLANK_LANGUAGE, contact }]]
      }
      const signer = detail.forms[language]
      return signer === undefined ? [] : [[language, { ...BLANK_LANGUAGE, ...signer }]]
    },
  )
  return { kind: detail.kind, label: detail.label, forms: Object.fromEntries(forms) }
}

/** Languages present in the draft, in the order the directory lists them. */
export function draftLanguages(draft: DetailDraft): ScenarioLanguage[] {
  return SCENARIO_LANGUAGES.filter((language) => draft.forms[language] !== undefined)
}

function signerForm(form: LanguageDraft): Partial<Record<SignerPart, string>> {
  return Object.fromEntries(
    SIGNER_PARTS.flatMap((part) => {
      const value = form[part].trim()
      return value ? [[part, value]] : []
    }),
  )
}

function candidate(draft: DetailDraft) {
  const forms = draftLanguages(draft).flatMap((language) => {
    const form = draft.forms[language] ?? BLANK_LANGUAGE
    return [[language, draft.kind === 'contact' ? form.contact.trim() : signerForm(form)]]
  })
  return { kind: draft.kind, label: draft.label.trim(), forms: Object.fromEntries(forms) }
}

const MESSAGES = {
  label: {
    empty: 'Enter a name for this detail.',
    other: 'Use one line without links, placeholders or emoji.',
  },
  contact: {
    empty: 'Enter an email address or a phone number.',
    other: 'Enter one email address or a phone number with 7 to 15 digits.',
  },
  part: {
    empty: 'Add a name, title or team.',
    other: 'Enter a name, title or team in words, without links, placeholders or emoji.',
  },
} as const

function faultKey(kind: DetailKind, path: readonly PropertyKey[]): string {
  const [first, language, part] = path.map(String)
  if (first !== 'forms' || language === undefined) return first ?? 'label'
  if (kind === 'contact') return `forms.${language}.contact`
  return part === undefined ? `forms.${language}.signer` : `forms.${language}.${part}`
}

function faultMessage(
  key: string,
  issue: z.core.$ZodIssue,
  values: ReturnType<typeof candidate>,
): string {
  if (key === 'forms') return 'Add at least one language.'
  if (issue.code === 'too_big' && typeof issue.maximum === 'number')
    return `Use ${issue.maximum} characters or fewer.`
  if (key === 'label') return values.label ? MESSAGES.label.other : MESSAGES.label.empty
  const [, language] = key.split('.')
  const form: unknown = language === undefined ? undefined : values.forms[language]
  if (key.endsWith('.contact'))
    return form ? MESSAGES.contact.other : MESSAGES.contact.empty
  return key.endsWith('.signer') ? MESSAGES.part.empty : MESSAGES.part.other
}

/** Check a draft with the shared rules. The first fault on each field wins. */
export function checkDraft(draft: DetailDraft): DraftCheck {
  const values = candidate(draft)
  const parsed = detailValuesSchema.safeParse(values)
  if (parsed.success) return { status: 'valid', values: parsed.data }
  const errors: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const key = faultKey(draft.kind, issue.path)
    errors[key] ??= faultMessage(key, issue, values)
  }
  return { status: 'invalid', errors }
}
