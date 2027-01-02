import type { MerchantAiNoticeDto } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import { MerchantAiDataHandling } from '#/contexts/identity/consent/ui/merchant-ai-data-handling'
import {
  DEFAULT_INBOX_HISTORY,
  INBOX_HISTORY_LABEL,
} from '#/contexts/property/profile/inbox-history.contracts'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { BackButton } from '#/components/ui/back-link'
import { Button } from '#/components/ui/button'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'
import { ConsentCheckbox } from '#/components/forms/consent-checkbox'
import type { SetupMember } from './property-setup-contract'
import {
  aiEnabledProperties,
  type PropertySetupPlan,
  type SetupFocus,
  type SetupPlan,
  type SetupPropertyFacts,
} from './setup-plan'
import { memberLabel, namesPhrase, replyLanguageLabel } from './setup-summaries'

type Props = Readonly<{
  plan: SetupPlan
  facts: readonly SetupPropertyFacts[]
  members: ReadonlyMap<string, SetupMember>
  notice: MerchantAiNoticeDto | null
  focus?: SetupFocus | undefined
  acknowledged: boolean
  onAcknowledgedChange: (acknowledged: boolean) => void
  saving: boolean
  onBack: () => void
  onSave: () => void
}>

const NOT_ASKED = 'Already set'
const SKIPPED = 'Skipped'
const ALREADY_DECIDED = 'Already decided'
const NOBODY_ELIGIBLE = 'Nobody eligible yet'
const CONNECT_GOOGLE = 'Connect Google first'
/** What a property can read instead of an answer of this person. */
const NOT_ANSWERS: ReadonlySet<string> = new Set([
  NOT_ASKED,
  SKIPPED,
  ALREADY_DECIDED,
  NOBODY_ELIGIBLE,
  CONNECT_GOOGLE,
])

function languageCell(entry: PropertySetupPlan, facts: SetupPropertyFacts | undefined) {
  if (entry.language) return replyLanguageLabel(entry.language)
  return facts?.replyLanguage ? NOT_ASKED : SKIPPED
}

function managerCell(
  entry: PropertySetupPlan,
  facts: SetupPropertyFacts | undefined,
  members: ReadonlyMap<string, SetupMember>,
) {
  if (entry.managerIds) {
    return entry.managerIds.map((userId) => memberLabel(members, userId)).join(', ')
  }
  if (facts && facts.managerIds.length > 0) return NOT_ASKED
  if (facts && facts.eligibleManagerIds.length === 0) return NOBODY_ELIGIBLE
  return SKIPPED
}

function aiCell(
  entry: PropertySetupPlan,
  facts: SetupPropertyFacts | undefined,
  plan: SetupPlan,
  notice: MerchantAiNoticeDto | null,
) {
  if (entry.ai === 'defer') return 'Not now'
  if (entry.ai === 'enable' && notice) {
    const titles = new Map(
      notice.payload.capabilities.map((capability) => [capability.id, capability.title]),
    )
    return `On: ${plan.aiCapabilities.map((id) => titles.get(id) ?? id).join(', ')}`
  }
  if (facts?.aiNeedsGoogle) return CONNECT_GOOGLE
  return facts?.aiDecided ? ALREADY_DECIDED : SKIPPED
}

const styleLabels = { dear: 'Formal', hello: 'Neutral', hi: 'Conversational' }
function replyVoiceCell(
  entry: PropertySetupPlan,
  facts: SetupPropertyFacts | undefined,
  focused = false,
) {
  if (entry.replyVoice) {
    const voice = entry.replyVoice
    return [
      voice.greeting
        ? styleLabels[voice.greeting]
        : focused
          ? 'Keep current greetings'
          : 'Set',
      focused && (voice.useFirstName ? 'use first names' : 'no first names'),
      voice.emojiMode === 'positive' ? 'emoji in positive replies' : 'emoji off',
      voice.signerName.trim(),
      voice.signerTitle.trim(),
      voice.contact.trim(),
    ]
      .filter(Boolean)
      .join(' · ')
  }
  return facts?.replyVoiceConfigured ? NOT_ASKED : SKIPPED
}

type AnswerRow = readonly [label: string, value: string]

/** The name and the Inbox start are not on the setup list: skipped, each has a value. */
function answersOffSetupList(
  entry: PropertySetupPlan,
  facts: SetupPropertyFacts | undefined,
): readonly AnswerRow[] {
  const name: readonly AnswerRow[] = entry.displayName
    ? [['Public display name', entry.displayName]]
    : []
  if (facts?.inboxHistoryChosen !== false) return name
  // The one row a skip keeps: these days apply although nothing is written.
  const history = entry.inboxHistory ?? DEFAULT_INBOX_HISTORY
  return [...name, ['Inbox start', INBOX_HISTORY_LABEL[history]]]
}

/** What will apply to the property, and whether a step on its setup list stays open. */
function propertyAnswers(
  entry: PropertySetupPlan,
  facts: SetupPropertyFacts | undefined,
  plan: SetupPlan,
  members: ReadonlyMap<string, SetupMember>,
  notice: MerchantAiNoticeDto | null,
) {
  const onSetupList: readonly AnswerRow[] = [
    ['Reply language', languageCell(entry, facts)],
    ['Review alerts', managerCell(entry, facts, members)],
    ['AI features', aiCell(entry, facts, plan, notice)],
  ]
  const voice: readonly AnswerRow[] = entry.replyVoice
    ? [['Reply voice', replyVoiceCell(entry, facts)]]
    : []
  return {
    propertyId: entry.propertyId,
    propertyName: entry.propertyName,
    rows: [
      ...answersOffSetupList(entry, facts),
      ...onSetupList.filter(([, value]) => !NOT_ANSWERS.has(value)),
      // Skipped, it follows the account, so no step stays open for it.
      ...voice,
    ],
    skipped: onSetupList.some(([, value]) => value === SKIPPED),
  }
}

/** Takes what every one of several properties shares out of their own rows. */
function splitAnswers(answers: readonly ReturnType<typeof propertyAnswers>[]) {
  const has = (rows: readonly AnswerRow[], [label, value]: AnswerRow) =>
    rows.some((row) => row[0] === label && row[1] === value)
  const shared =
    answers.length > 1
      ? answers[0]!.rows.filter((row) =>
          answers.every((property) => has(property.rows, row)),
        )
      : []
  return {
    shared,
    properties: answers.map((property) => ({
      ...property,
      rows: property.rows.filter((row) => !has(shared, row)),
    })),
    skipped: answers.some((property) => property.skipped),
  }
}

function AnswerList({ rows }: Readonly<{ rows: readonly AnswerRow[] }>) {
  return (
    <DescriptionList stacked>
      {rows.map(([label, value]) => (
        <DescriptionItem key={label} term={label}>
          {value}
        </DescriptionItem>
      ))}
    </DescriptionList>
  )
}

function SavedAnswers({
  shared,
  properties,
  skipped,
}: Readonly<ReturnType<typeof splitAnswers>>) {
  const own = properties.filter((property) => property.rows.length > 0)
  const rest = properties
    .filter((property) => property.rows.length === 0)
    .map((property) => property.propertyName)
  return (
    <div className="flex flex-col gap-4 wrap-anywhere">
      {shared.length > 0 ? (
        <div className="space-y-2">
          <h4 className="font-semibold">For all {properties.length} properties</h4>
          <AnswerList rows={shared} />
        </div>
      ) : null}
      {/* Before the properties’ own answers: "above" is the shared block only. */}
      {rest.length > 0 ? (
        <p className="text-sm">
          {namesPhrase(rest, rest.length)}:{' '}
          {shared.length > 0 ? 'the same as above.' : 'nothing changes.'}
        </p>
      ) : null}
      {own.length > 0 ? (
        <ul className="divide-y border-y">
          {own.map((property) => (
            <li key={property.propertyId} className="space-y-2 py-4">
              <h4 className="font-semibold">{property.propertyName}</h4>
              <AnswerList rows={property.rows} />
            </li>
          ))}
        </ul>
      ) : null}
      {skipped ? (
        <p className="text-sm text-muted-foreground">
          Skipped questions stay on each property’s setup list.
        </p>
      ) : null}
    </div>
  )
}

/**
 * The one acknowledgement of a consent ceremony, naming every property it
 * covers: one in its sentence, several as a list under it. The call to action
 * names none (merchant-ai-notice-2026-10-17.v1), so this is where a manager
 * reads what they agree for.
 */
function AiAcknowledgement({
  properties,
  acknowledged,
  saving,
  onAcknowledgedChange,
}: Readonly<{
  properties: readonly PropertySetupPlan[]
  acknowledged: boolean
  saving: boolean
  onAcknowledgedChange: (acknowledged: boolean) => void
}>) {
  const several = properties.length > 1
  return (
    <ConsentCheckbox
      id="setup-ai-acknowledgement"
      checked={acknowledged}
      disabled={saving}
      onCheckedChange={onAcknowledgedChange}
      description="Required to enable AI features. RepKey records who agreed and the notice version they read."
      listed={
        several
          ? properties.map((property) => ({
              key: property.propertyId,
              label: property.propertyName,
            }))
          : undefined
      }
    >
      {several
        ? `I have read this notice and agree to this data use on behalf of my organization for these ${properties.length} properties:`
        : `I have read this notice and agree to this data use for ${properties[0]?.propertyName} on behalf of my organization.`}
    </ConsentCheckbox>
  )
}

/**
 * What will be saved for every property, and, when AI is turned on, the
 * consent ceremony (decisions 3 and 4): the served notice, one explicit
 * acknowledgement naming every property, and the notice's call to action.
 */
export function SetupReview({
  focus,
  plan,
  facts,
  members,
  notice,
  acknowledged,
  onAcknowledgedChange,
  saving,
  onBack,
  onSave,
}: Props) {
  const factsById = new Map(facts.map((property) => [property.propertyId, property]))
  const aiProperties = aiEnabledProperties(plan)
  const consentNeeded = aiProperties.length > 0
  const nothingToSave = plan.properties.every(
    (entry) =>
      entry.displayName === null &&
      entry.inboxHistory == null &&
      entry.language === null &&
      entry.managerIds === null &&
      entry.ai === null &&
      entry.replyVoice == null,
  )

  return (
    <section aria-labelledby="setup-review-title" className="flex flex-col gap-5">
      <div>
        <h3 id="setup-review-title" className="text-lg font-semibold tracking-tight">
          Review and save
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {focus
            ? 'Check each property before you save. Existing settings stay in place.'
            : 'Check the answers for each property. You can finish skipped steps later.'}
        </p>
      </div>

      {focus ? (
        <ul className="divide-y border-y">
          {plan.properties.map((entry) => {
            const property = factsById.get(entry.propertyId)
            return (
              <li key={entry.propertyId} className="space-y-1 py-4 wrap-anywhere">
                <h4 className="font-semibold">{entry.propertyName}</h4>
                {focus === 'style' ? (
                  <>
                    <p>
                      Greeting and signature · {replyVoiceCell(entry, property, true)}
                    </p>
                    <p>
                      Reply language ·{' '}
                      {entry.language
                        ? languageCell(entry, property)
                        : property?.replyLanguage
                          ? replyLanguageLabel(property.replyLanguage)
                          : SKIPPED}
                    </p>
                  </>
                ) : (
                  <p>
                    {focus === 'alerts'
                      ? managerCell(entry, property, members)
                      : aiCell(entry, property, plan, notice)}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <SavedAnswers
          {...splitAnswers(
            plan.properties.map((entry) =>
              propertyAnswers(
                entry,
                factsById.get(entry.propertyId),
                plan,
                members,
                notice,
              ),
            ),
          )}
        />
      )}

      {consentNeeded && notice ? (
        <section aria-labelledby="setup-ai-notice-title" className="flex flex-col gap-5">
          <div>
            <h4 id="setup-ai-notice-title" className="font-semibold">
              {notice.payload.title}
            </h4>
            <p className="mt-1 text-sm text-muted-foreground">{notice.payload.summary}</p>
          </div>
          <MerchantAiDataHandling notice={notice} />
          <AiAcknowledgement
            properties={aiProperties}
            acknowledged={acknowledged}
            saving={saving}
            onAcknowledgedChange={onAcknowledgedChange}
          />
        </section>
      ) : null}

      {nothingToSave ? (
        <Alert variant="info">
          <AlertTitle>Nothing to save</AlertTitle>
          <AlertDescription>
            Every question was skipped. Go back to answer them, or finish later: review
            alerts on the Team page, everything else in each property’s settings.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
        <BackButton label="Back to questions" disabled={saving} onClick={onBack} />
        <Button
          type="button"
          pending={saving}
          disabled={nothingToSave || (consentNeeded && (!acknowledged || !notice))}
          onClick={onSave}
        >
          {consentNeeded && notice ? notice.payload.ctaTemplate : 'Save setup'}
        </Button>
      </div>
    </section>
  )
}
