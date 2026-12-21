import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { starRangeWords, type RatingWordingPicker } from './reply-template-editor-preview'

type Props = Readonly<{
  id: string
  picker: RatingWordingPicker
  languageLabel: string
  starsMin: number
  starsMax: number
  invalid: boolean
  onChange: (wording: string) => void
}>

/** Star-only bodies come from reviewed neutral wording that fits every star in the range. */
export function ReplyTemplateRatingPicker(props: Props) {
  const { picker, starsMin, starsMax } = props
  const range = starRangeWords(starsMin, starsMax)
  return (
    <div className="flex flex-col gap-2">
      <Select
        value={picker.selected ?? ''}
        onValueChange={props.onChange}
        disabled={picker.choices.length === 0}
      >
        <SelectTrigger id={props.id} aria-invalid={props.invalid}>
          <SelectValue placeholder="Choose a reviewed wording" />
        </SelectTrigger>
        <SelectContent>
          {picker.choices.map((choice) => (
            <SelectItem key={choice} value={choice}>
              {choice}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {picker.earlier === null ? null : (
        <p className="text-sm text-muted-foreground">
          Current wording “{picker.earlier}”{' '}
          {picker.earlierFits
            ? 'still fits this range.'
            : `does not fit ${range}. Choose a reviewed wording to replace it.`}
        </p>
      )}
      {picker.choices.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No reviewed {props.languageLabel} wording covers {range} yet. Change the star
          range, or write the reply yourself in Inbox.
        </p>
      ) : null}
    </div>
  )
}
