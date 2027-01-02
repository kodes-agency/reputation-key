// The words of the "See every customer view" row on the review page.

/** The line beside "See every customer view". */
export const describeStatesSummary = (
  languageCount: number,
  skipPrivateRating = false,
): string =>
  `${skipPrivateRating ? 'Google review' : 'Arrival, after each rating and done'} · in ${languageCount} ${languageCount === 1 ? 'language' : 'languages'}`
