import { z } from 'zod/v4'
import {
  PRINT_KIT_MAX_LANGUAGES,
  PRINT_KIT_PAPERS,
} from '#/shared/domain/portal-print-kit'
import { PRINT_CALLS_TO_ACTION } from '#/shared/domain/portal-print-copy'
import {
  PRINT_CUSTOM_MAX_CHARACTERS,
  normalisePrintText,
  hasPrintControlCharacters,
} from '#/shared/domain/portal-print-custom'
import {
  PRINT_LOOKS,
  PRINT_ORIENTATIONS,
  PRINT_PIECES,
  PRINT_PRINTERS,
} from '#/shared/domain/portal-print'
import { PRINT_MAX_QUANTITY } from '#/shared/domain/portal-print-offer'
import { guestLocaleSchema } from '#/shared/domain-schemas/guest-locale-schemas'

const MAX_FIELD = `Keep each line to ${PRINT_CUSTOM_MAX_CHARACTERS} characters`

/** One field of the manager's own words: one line, normalised as Share normalises it. */
const customFieldSchema = z
  .string()
  // A pasted paragraph is bounded before it is read; the normalised words are bounded below.
  .max(PRINT_CUSTOM_MAX_CHARACTERS * 4, MAX_FIELD)
  .refine((text) => !hasPrintControlCharacters(text), {
    message: 'Use letters, numbers and punctuation only',
  })
  .transform(normalisePrintText)
  .refine((text) => [...text].length <= PRINT_CUSTOM_MAX_CHARACTERS, {
    message: MAX_FIELD,
  })

/** One language's own words (§5.6): a headline, and a sub-line that may be empty. */
const customCopySchema = z.object({
  headline: customFieldSchema.refine((text) => text !== '', {
    message: 'Write a headline, or pick a wording',
  }),
  subline: customFieldSchema,
})

/** The own words of a print or of a saved wording: guest languages only, each a headline and a sub-line. */
export const printCustomWordsSchema = z.partialRecord(guestLocaleSchema, customCopySchema)

/**
 * A print (design spec §11): a piece, upright or wide, in a look,
 * for the manager's printer or a print shop, in one or two of the Portal's
 * languages with one call to action: a wording of Share's menu, and the
 * manager's own words for each language where they wrote them (`customWords`,
 * only languages of the print, each a headline and a sub-line, trimmed, on one
 * line, at most 60 characters; the wording stays as where they started). Whether the languages are the Portal's own,
 * and whether the piece prints on its code, is the use case's to say.
 *
 * `paper` is the paper the Property's country prints on unless the request
 * names one. `quantity` is how many pieces the manager needs; `fillSpares`
 * prints the last sheet's spare cells too, and `perSheet` asks for fewer pieces
 * a sheet than fit. A print shop's file is one piece per page, so it ignores the
 * three, though they are still checked. `cropMarks` is the print shop's own
 * option (More options, off by default): the page grows to carry crop marks along
 * the trim; from the manager's printer it is ignored. `backPage` adds the optional
 * back page of a card (More options, off by default): its logo and the property's
 * name; a tent has none, since it prints its front on both faces.
 */
export const downloadPortalPrintInputSchema = z
  .object({
    portalId: z.string().min(1, 'Portal ID is required'),
    /** The artwork and code the manager saw. Older clients omit the pair. */
    reviewedPrint: z
      .strictObject({
        liveVersion: z.number().int().positive(),
        codeVersion: z.number().int().positive(),
      })
      .optional(),
    piece: z.enum(PRINT_PIECES),
    orientation: z.enum(PRINT_ORIENTATIONS),
    look: z.enum(PRINT_LOOKS),
    paper: z.enum(PRINT_KIT_PAPERS).optional(),
    printer: z.enum(PRINT_PRINTERS),
    quantity: z
      .number()
      .int('Enter a whole number of pieces')
      .min(1, 'Print one piece at least')
      .max(PRINT_MAX_QUANTITY, `Print at most ${PRINT_MAX_QUANTITY} at a time`),
    fillSpares: z.boolean().default(false),
    cropMarks: z.boolean().default(false),
    backPage: z.boolean().default(false),
    perSheet: z.number().int().min(1).optional(),
    languages: z
      .array(guestLocaleSchema)
      .min(1, 'Choose a language for the print')
      .max(PRINT_KIT_MAX_LANGUAGES, 'A print carries at most two languages')
      .refine((languages) => new Set(languages).size === languages.length, {
        message: 'Choose two different languages',
      }),
    callToAction: z.enum(PRINT_CALLS_TO_ACTION),
    customWords: printCustomWordsSchema.nullish(),
  })
  .refine(
    (input) =>
      input.customWords == null ||
      Object.keys(input.customWords).every((locale) =>
        (input.languages as readonly string[]).includes(locale),
      ),
    {
      message: 'Write your own words only in the languages you print',
      path: ['customWords'],
    },
  )

type ParsedInput = z.output<typeof downloadPortalPrintInputSchema>

/** The parsed input, with the languages read-only. */
export type DownloadPortalPrintInput = Readonly<
  Omit<ParsedInput, 'languages'> & {
    languages: readonly ParsedInput['languages'][number][]
  }
>
