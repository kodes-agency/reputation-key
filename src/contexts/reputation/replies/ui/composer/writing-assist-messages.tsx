// What the AI and template tools have to say in a phone's writing view, by priority. The
// dock prints the same as lines under its row (`reply-suggestion-controls.tsx`).
import { Button } from '#/components/ui/button'
import { languageAction } from './reply-assist-language'
import {
  unavailableToolReason,
  useSuggestionFix,
  type ReplySuggestionProps,
} from './reply-suggestion-controls'
import { useAnswersFirst, useCurrentProblem } from './use-current-problem'
import { MessageAction, type WritingMessage } from './writing-messages'

type Props = ReplySuggestionProps &
  Readonly<{
    text: string
    unavailableReasonId: string
    hasSuggestion: boolean
    /** The box is empty and nothing else stands in it: the tools are what comes next. */
    toolsComeNext: boolean
    /** AI takes longer than usual, in the words that are also announced. */
    slowDraft: string | null
    /** A template stands where the manager asked for a draft, and why. */
    templateInstead: string | null
    onChooseLanguage: () => void
    onOpenTemplates: () => void
  }>

/** Each tool keeps its error until it is used again; only the newer one is news. */
function useAssistProblems(props: Props) {
  const { templateError, aiError, isGenerating, hasSuggestion } = props
  // One after the other: a new request begins while the error of the last one still counts.
  const unanswered = useCurrentProblem(templateError, isGenerating)
  return {
    template: useCurrentProblem(unanswered, aiError !== null || hasSuggestion),
    ai: useCurrentProblem(aiError, templateError !== null),
  }
}

export function useAssistMessages(props: Props): readonly WritingMessage[] {
  const { link, askAdmin } = useSuggestionFix(props)
  const problem = useAssistProblems(props)
  const isAnswer = useAnswersFirst(
    props.isGenerating || props.isLoadingTemplate || props.isListingTemplates,
    props.text,
  )
  const otherWay = props.aiOffersTemplate && (
    <MessageAction disabled={props.disabled} onPress={props.onUseTemplateInstead}>
      Use a template
    </MessageAction>
  )
  return [
    {
      key: 'assist-problem',
      text: problem.ai && [problem.ai, askAdmin].filter(Boolean).join(' '),
      // Busy is our own capacity, not a failure: it reads as a wait.
      quiet: props.aiBusyUntil != null,
      isAnswer,
      action: link ? (
        <Button asChild variant="link" size="inline" textSize="inherit">
          {link}
        </Button>
      ) : (
        otherWay
      ),
    },
    { key: 'assist-template-problem', text: problem.template, isAnswer },
    {
      key: 'assist-unavailable',
      id: props.unavailableReasonId,
      text: unavailableToolReason(props),
      quiet: true,
      // Someone who writes the reply does not need the tool.
      unseen: !props.toolsComeNext,
      action: !props.hasTarget && (
        <MessageAction onPress={props.onChooseLanguage}>
          {languageAction(props.languageChoices.options)}
        </MessageAction>
      ),
    },
    {
      key: 'assist-slow',
      text: props.slowDraft,
      quiet: true,
      silent: true,
      action: (
        <MessageAction onPress={props.onOpenTemplates}>Use a template</MessageAction>
      ),
    },
    { key: 'assist-instead', text: props.templateInstead, quiet: true },
    {
      key: 'assist-loading',
      text: props.isLoadingTemplate ? 'Loading template…' : null,
      quiet: true,
    },
  ]
}
