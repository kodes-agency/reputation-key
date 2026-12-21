import { Fragment } from 'react'
import { TONE_FILL, TONE_INK } from '#/components/ui/tone'
import { cn } from '#/shared/class-names/utils'
import {
  bodyPreviewSegments,
  type TemplateBodyPreview,
} from './reply-template-editor-preview'

const FIELD_LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

export function ReplyTemplateBodyPreview({
  preview,
  languageLabel,
}: Readonly<{ preview: TemplateBodyPreview; languageLabel: string }>) {
  return (
    <section aria-labelledby="template-body-preview" className="flex flex-col gap-2">
      <h3 id="template-body-preview" className="font-medium">
        Body preview
      </h3>
      <p className="text-sm text-muted-foreground">{preview.note}</p>
      <div className="rounded-lg border bg-muted/30 p-4">
        <p className="whitespace-pre-wrap text-sm leading-relaxed">
          {preview.text.length === 0
            ? `No ${languageLabel} wording yet.`
            : bodyPreviewSegments(preview.text).map((segment, index) =>
                segment.slot ? (
                  <mark
                    key={index}
                    className={cn('rounded-sm px-0.5', TONE_FILL.warn, TONE_INK.warn)}
                  >
                    {segment.text}
                  </mark>
                ) : (
                  <Fragment key={index}>{segment.text}</Fragment>
                ),
              )}
        </p>
      </div>
      {preview.unfinished.length > 0 ? (
        <p className="text-sm">
          Fill in or remove {FIELD_LIST.format(preview.unfinished)} in Inbox before
          sending.
        </p>
      ) : null}
    </section>
  )
}
