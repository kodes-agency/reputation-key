// A phone's writing view has one line for all its messages, so an old one has to go.
import { useState } from 'react'

/**
 * A problem for as long as it answers what the manager did last. It is kept until its own
 * tool is used again, so once something newer has begun it would hide what that has to say.
 */
export function useCurrentProblem(
  problem: string | null,
  somethingNewer: boolean,
): string | null {
  const [seen, setSeen] = useState({ problem, somethingNewer, isOld: false })
  if (seen.problem === problem && seen.somethingNewer === somethingNewer)
    return seen.isOld ? null : problem
  const isOld =
    seen.problem === problem && (seen.isOld || (somethingNewer && !seen.somethingNewer))
  setSeen({ problem, somethingNewer, isOld })
  return isOld ? null : problem
}

/**
 * Whether what the manager pressed last still has the word. Its answer comes before the
 * reason why these words cannot be sent, until the words change: then that is news again.
 */
export function useAnswersFirst(isWorking: boolean, text: string): boolean {
  const [asked, setAsked] = useState({ isWorking, text })
  if (asked.isWorking === isWorking) return asked.text === text
  setAsked({ isWorking, text })
  return true
}
