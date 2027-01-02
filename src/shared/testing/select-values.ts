/**
 * The words each closed select prints in server markup, in reading order: '' for one
 * that stays empty until the browser has mounted its list.
 */
export const selectValues = (html: string): readonly string[] =>
  [...html.matchAll(/data-slot="select-value"[^>]*>(.*?)<svg\b/gu)].map(([, value]) =>
    value!.replace(/<[^>]+>/gu, ''),
  )
