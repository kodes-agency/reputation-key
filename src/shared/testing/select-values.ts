/** The words between the tags of a piece of markup, in reading order. */
const textBetweenTags = (markup: string): string =>
  [...markup.matchAll(/(?:^|>)([^<]+)/gu)].map(([, text]) => text).join('')

/**
 * The words each closed select prints in server markup, in reading order: '' for one
 * that stays empty until the browser has mounted its list.
 */
export const selectValues = (html: string): readonly string[] =>
  [...html.matchAll(/data-slot="select-value"[^>]*>(.*?)<svg\b/gu)].map(([, value]) =>
    textBetweenTags(value!),
  )
