// Writing one contact or signature. Values are staged only after the admin ticks the
// confirmation for exactly these values. Any later edit clears that tick.
import { X } from 'lucide-react'
import { ConsentCheckbox } from '#/components/forms/consent-checkbox'
import { FormFieldFrame, describedByOf } from '#/components/forms/form-field-frame'
import { AddAction } from '#/components/ui/add-action'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { FieldError } from '#/components/ui/field'
import { IconButton } from '#/components/ui/icon-button'
import { Input } from '#/components/ui/input'
import { SectionTitle } from '#/components/ui/section-title'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { SCENARIO_LANGUAGES } from '#/shared/reply-library/scenario-settings'
import {
  BLANK_LANGUAGE,
  SIGNER_PARTS,
  draftLanguages,
  type DetailDraft,
  type DraftErrors,
  type LanguageDraft,
} from './reply-details-draft'
import {
  KIND_LABEL,
  KIND_NOUN,
  LANGUAGE_LABEL,
  type DetailKind,
  type ScenarioLanguage,
} from './reply-details-words'

export type OpenDraft = Readonly<{
  draft: DetailDraft
  confirmed: boolean
  /** Field faults from the last attempt to add it, cleared on the next edit. */
  errors: DraftErrors
  message: string | null
}>

const KINDS: readonly { value: DetailKind; label: string }[] = [
  { value: 'signer', label: KIND_LABEL.signer },
  { value: 'contact', label: KIND_LABEL.contact },
]
const PART_LABEL = { name: 'Name', title: 'Title', team: 'Team' } as const

type TextFieldProps = Readonly<{
  id: string
  label: string
  value: string
  error: string | undefined
  description?: string
  optional?: boolean
  disabled: boolean
  onChange: (value: string) => void
}>

function TextField({
  id,
  label,
  value,
  error,
  description,
  optional,
  disabled,
  onChange,
}: TextFieldProps) {
  const invalid = error !== undefined
  return (
    <FormFieldFrame
      id={id}
      label={label}
      optional={optional}
      description={description}
      invalid={invalid}
      errors={invalid ? [{ message: error }] : undefined}
    >
      <Input
        id={id}
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedByOf(id, description, invalid)}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormFieldFrame>
  )
}

type LanguageProps = Readonly<{
  id: string
  kind: DetailKind
  language: ScenarioLanguage
  form: LanguageDraft
  errors: DraftErrors
  disabled: boolean
  onChange: (form: LanguageDraft | null) => void
}>

function LanguageFields({
  id,
  kind,
  language,
  form,
  errors,
  disabled,
  onChange,
}: LanguageProps) {
  const name = LANGUAGE_LABEL[language]
  const key = `forms.${language}`
  const groupError = errors[`${key}.signer`]
  const set = (part: keyof LanguageDraft) => (value: string) =>
    onChange({ ...form, [part]: value })
  return (
    <fieldset
      className="flex flex-col gap-3 rounded-lg border p-4"
      aria-describedby={groupError ? `${id}-error` : undefined}
    >
      <div className="flex items-center justify-between gap-2">
        <legend className="text-sm font-medium">{name}</legend>
        <IconButton
          label={`Remove the ${name} version`}
          variant="ghost"
          disabled={disabled}
          onClick={() => onChange(null)}
        >
          <X aria-hidden />
        </IconButton>
      </div>
      {language === 'all' ? (
        <p className="text-sm text-muted-foreground">
          Used for any language without its own version.
        </p>
      ) : null}
      {kind === 'contact' ? (
        <TextField
          id={`${id}-contact`}
          label="Email or phone"
          value={form.contact}
          error={errors[`${key}.contact`]}
          disabled={disabled}
          onChange={set('contact')}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {SIGNER_PARTS.map((part) => (
            <TextField
              key={part}
              id={`${id}-${part}`}
              label={PART_LABEL[part]}
              optional
              value={form[part]}
              error={errors[`${key}.${part}`]}
              disabled={disabled}
              onChange={set(part)}
            />
          ))}
        </div>
      )}
      {groupError ? <FieldError id={`${id}-error`}>{groupError}</FieldError> : null}
    </fieldset>
  )
}

type Props = Readonly<{
  id: string
  title: string
  /** True for a new entry, which may still choose its type. */
  isNew: boolean
  open: OpenDraft
  /** What the change reaches, shown before the admin confirms. */
  reach: string | null
  disabled: boolean
  onChange: (open: OpenDraft) => void
  onStage: () => void
  onDiscard: () => void
}>

export function ReplyDetailsForm({
  id,
  title,
  isNew,
  open,
  reach,
  disabled,
  onChange,
  onStage,
  onDiscard,
}: Props) {
  const { draft, errors } = open
  // Any edit asks for a fresh confirmation and clears the last refusal.
  const edit = (next: DetailDraft) =>
    onChange({ draft: next, confirmed: false, errors: {}, message: null })
  const setForm = (language: ScenarioLanguage, form: LanguageDraft | null) => {
    const { [language]: _removed, ...rest } = draft.forms
    edit({ ...draft, forms: form === null ? rest : { ...rest, [language]: form } })
  }
  const missing = SCENARIO_LANGUAGES.filter(
    (language) => draft.forms[language] === undefined,
  )
  const noun = KIND_NOUN[draft.kind]
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
    >
      <SectionTitle level={3} id={`${id}-title`}>
        {title}
      </SectionTitle>
      {isNew ? (
        <FormFieldFrame id={`${id}-kind`} label="Type" invalid={false}>
          <SegmentedControl
            aria-label="Type"
            value={draft.kind}
            options={KINDS}
            disabled={disabled}
            onValueChange={(value) =>
              edit({ ...draft, kind: value === 'contact' ? 'contact' : 'signer' })
            }
          />
        </FormFieldFrame>
      ) : null}
      <TextField
        id={`${id}-label`}
        label="Name in this list"
        description="Helps you pick it in reply settings."
        value={draft.label}
        error={errors.label}
        disabled={disabled}
        onChange={(label) => edit({ ...draft, label })}
      />
      <div className="flex flex-col gap-3">
        {draftLanguages(draft).map((language) => (
          <LanguageFields
            key={language}
            id={`${id}-${language}`}
            kind={draft.kind}
            language={language}
            form={draft.forms[language] ?? BLANK_LANGUAGE}
            errors={errors}
            disabled={disabled}
            onChange={(form) => setForm(language, form)}
          />
        ))}
        {errors.forms ? <FieldError>{errors.forms}</FieldError> : null}
        {missing.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {missing.map((language) => (
              <AddAction
                key={language}
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => setForm(language, BLANK_LANGUAGE)}
              >
                {language === 'all'
                  ? 'Add a version for all languages'
                  : `Add ${LANGUAGE_LABEL[language]} version`}
              </AddAction>
            ))}
          </div>
        ) : null}
      </div>
      {reach ? <p className="text-sm text-muted-foreground">{reach}</p> : null}
      <ConsentCheckbox
        id={`${id}-confirm`}
        checked={open.confirmed}
        disabled={disabled}
        error={errors.confirm}
        onCheckedChange={(confirmed) =>
          onChange({ ...open, confirmed, errors: {}, message: null })
        }
      >
        This {noun} is correct and may appear in public replies.
      </ConsentCheckbox>
      {open.message ? (
        <Alert variant="destructive">
          <AlertDescription>{open.message}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={disabled} onClick={onDiscard}>
          Discard
        </Button>
        <Button type="button" disabled={disabled} onClick={onStage}>
          Add to changes
        </Button>
      </div>
    </section>
  )
}
