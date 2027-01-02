import type { MerchantAiNoticeDto } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
} from '#/components/ui/questionnaire'
import type { SetupMember } from './property-setup-contract'
import { SetupAiQuestion } from './setup-ai-question'
import { SetupDisplayNameQuestion } from './setup-display-name-question'
import { SetupInboxStartQuestion } from './setup-inbox-start-question'
import { SetupLanguageQuestion } from './setup-language-question'
import { SetupManagerQuestion } from './setup-manager-question'
import { SetupReplyVoiceQuestion } from './setup-reply-voice-question'
import {
  propertiesAskedAi,
  propertiesAskedDisplayName,
  propertiesAskedInboxStart,
  propertiesAskedLanguage,
  propertiesAskedManagers,
  propertiesAskedReplyVoice,
  type SetupAnswers,
  type SetupFocus,
  type SetupPropertyFacts,
} from './setup-plan'

type Props = Readonly<{
  facts: readonly SetupPropertyFacts[]
  members: ReadonlyMap<string, SetupMember>
  notice: MerchantAiNoticeDto | null
  focus?: SetupFocus | undefined
  answers: SetupAnswers
  onAnswersChange: (answers: SetupAnswers) => void
  onReview: () => void
}>

/**
 * The public display name, where the Inbox starts, then the questions of
 * decision 2, one at a time. A question only lists the properties that still
 * need it; one no property needs is not asked at all. Skipping leaves that step
 * pending on the property's setup checklist; a skipped name keeps the automatic
 * one, a skipped reply voice follows the account, and a skipped Inbox start
 * keeps the line of 30 days.
 */
export function SetupQuestionnaire({
  facts,
  focus,
  members,
  notice,
  answers,
  onAnswersChange,
  onReview,
}: Props) {
  const {
    displayNameProperties,
    inboxStartProperties,
    languageProperties,
    managerProperties,
    aiProperties,
    replyVoiceProperties,
  } = questionsFor(facts, focus)

  return (
    <Questionnaire
      aria-label="Set up properties"
      className="rounded-xl border bg-card p-4 sm:p-6"
      onSubmit={(event) => {
        event.preventDefault()
        onReview()
      }}
    >
      <QuestionnaireProgress />
      {displayNameProperties.length > 0 ? (
        <SetupDisplayNameQuestion
          properties={displayNameProperties}
          answer={answers.displayName}
          disabled={false}
          onAnswerChange={(displayName) => onAnswersChange({ ...answers, displayName })}
        />
      ) : null}
      {inboxStartProperties.length > 0 ? (
        <SetupInboxStartQuestion
          properties={inboxStartProperties}
          answer={answers.inboxStart ?? null}
          disabled={false}
          onAnswerChange={(inboxStart) => onAnswersChange({ ...answers, inboxStart })}
        />
      ) : null}
      {focus === 'style' && replyVoiceProperties.length > 0 ? (
        <SetupReplyVoiceQuestion
          part="tone"
          properties={replyVoiceProperties}
          answer={answers.replyVoice ?? null}
          disabled={false}
          onAnswerChange={(replyVoice) => onAnswersChange({ ...answers, replyVoice })}
        />
      ) : null}
      {languageProperties.length > 0 ? (
        <SetupLanguageQuestion
          properties={languageProperties}
          answer={answers.language}
          disabled={false}
          onAnswerChange={(language) => onAnswersChange({ ...answers, language })}
        />
      ) : null}
      {managerProperties.length > 0 ? (
        <SetupManagerQuestion
          properties={managerProperties}
          members={members}
          answer={answers.managers}
          disabled={false}
          onAnswerChange={(managers) => onAnswersChange({ ...answers, managers })}
        />
      ) : null}
      {aiProperties.length > 0 && notice ? (
        <SetupAiQuestion
          properties={aiProperties}
          notice={notice}
          answer={answers.ai}
          disabled={false}
          onAnswerChange={(ai) => onAnswersChange({ ...answers, ai })}
        />
      ) : null}
      {replyVoiceProperties.length > 0 ? (
        <SetupReplyVoiceQuestion
          part={focus === 'style' ? 'signature' : 'both'}
          properties={replyVoiceProperties}
          answer={answers.replyVoice ?? null}
          disabled={false}
          onAnswerChange={(replyVoice) => onAnswersChange({ ...answers, replyVoice })}
        />
      ) : null}
      <QuestionnaireActions>
        <QuestionnairePrevious />
        {!focus && <QuestionnaireSkip>Skip for now</QuestionnaireSkip>}
        <QuestionnaireNext />
        <QuestionnaireSubmit>Review answers</QuestionnaireSubmit>
      </QuestionnaireActions>
    </Questionnaire>
  )
}

function questionsFor(facts: readonly SetupPropertyFacts[], focus?: SetupFocus) {
  return {
    displayNameProperties: focus ? [] : propertiesAskedDisplayName(facts),
    inboxStartProperties: focus ? [] : propertiesAskedInboxStart(facts),
    languageProperties: !focus || focus === 'style' ? propertiesAskedLanguage(facts) : [],
    managerProperties: !focus || focus === 'alerts' ? propertiesAskedManagers(facts) : [],
    aiProperties: !focus || focus === 'ai' ? propertiesAskedAi(facts) : [],
    replyVoiceProperties:
      !focus || focus === 'style' ? propertiesAskedReplyVoice(facts) : [],
  }
}

export function setupQuestionCount(
  facts: readonly SetupPropertyFacts[],
  focus?: SetupFocus,
): number {
  const questions = questionsFor(facts, focus)
  const tone = focus === 'style' && questions.replyVoiceProperties.length > 0
  return (
    Object.values(questions).filter((asked) => asked.length > 0).length + (tone ? 1 : 0)
  )
}
