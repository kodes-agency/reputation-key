import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'

/** What the manager has to change before Google can be sent these words, or null. */
export function replyTextProblem(text: string): string | null {
  const problem = replyCommentProblem(text)
  if (problem === null || problem === 'empty') return null
  return problem === 'too_long'
    ? 'Shorten the reply before sending.'
    : 'Remove the unsupported character before sending.'
}
