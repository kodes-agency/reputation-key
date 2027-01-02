// A suggestion in a phone's writing view. It stands where the text stands, at the size of
// the text, and its buttons are the row's (`writing-foot.tsx`).
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { ShieldCheck, Sparkles } from 'lucide-react'
import { cn } from '#/shared/class-names/utils'
import { INBOX_SCROLL_REGION } from '../../../inbox/ui/page/use-inbox-keyboard-shortcuts'
import { WRITING_LABEL_CLASS, WRITING_LABEL_GLYPH_CLASS } from './composer-dock-rows'

function Part({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <>
      {' '}
      <span className="font-normal text-muted-foreground">· {children}</span>
    </>
  )
}

/**
 * The text row under it is the scroller, and the label stays at its top. It starts at the
 * beginning of the suggestion, wherever the text before it was scrolled to, and takes the
 * focus that `Stop` leaves behind.
 */
export function WritingSuggestion({
  isAi,
  language,
  languageTag,
  situation,
  replaces,
  children,
}: Readonly<{
  /** False for a checked template: nobody may think that AI wrote it. */
  isAi: boolean
  language: string | null
  languageTag: string | null
  situation?: string
  /** The box holds words that `Use draft` replaces. */
  replaces: boolean
  children: ReactNode
}>) {
  const words = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = words.current?.closest('section')?.parentElement
    if (row) row.scrollTop = 0
    if (document.activeElement?.contains(words.current))
      words.current?.focus({ preventScroll: true })
  }, [])
  const Glyph = isAi ? Sparkles : ShieldCheck
  return (
    <section aria-label="Draft suggestion" className="flex grow flex-col">
      <div
        className={cn('sticky top-0 flex items-start bg-card px-4', WRITING_LABEL_CLASS)}
      >
        <Glyph aria-hidden="true" className={WRITING_LABEL_GLYPH_CLASS} />
        <p>
          <span>{isAi ? 'AI suggestion' : 'Template'}</span>
          {language !== null && <Part>{language}</Part>}
          {situation !== undefined && <Part>{situation}</Part>}
          {replaces && <Part>Replaces what you wrote</Part>}
        </p>
      </div>
      <div
        ref={words}
        role="region"
        aria-label="Suggested reply"
        tabIndex={0}
        dir="auto"
        lang={languageTag ?? undefined}
        className="grow px-4 pb-2.5 text-base leading-relaxed wrap-anywhere whitespace-pre-wrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        {...{ [INBOX_SCROLL_REGION]: '' }}
      >
        {children}
      </div>
    </section>
  )
}
