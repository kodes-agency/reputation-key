// Unmodified Fontsource subsets. SIL OFL licenses are beside the WOFF2 files
// under public/fonts/guest-layouts. Anton, Inter, Oswald, Lora, Roboto Condensed
// and Ysabeau Office are 6.0.1. Instrument Serif and Manrope are 6.0.0.
//
// The glyph ranges belong to the subset, and are identical across its weights.
// Some punctuation overlaps Cyrillic, so keep Latin last in each weight.
const CYRILLIC = 'U+20, U+A0, U+301, U+400-45F, U+490-491, U+4B0-4B1, U+2116'
const LATIN_ACCENTS =
  'U+1EA0-1EA1, U+1EA4-1EAD, U+1EB8-1EB9, U+1EBE-1EC7, U+1ECC-1ECD, U+1ED0-1ED9'
const PUNCTUATION =
  'U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2032-2033, U+2039-203A, U+2044, U+20AC, U+2122'

type GuestFace = Readonly<{
  name: string
  weights: readonly number[]
  latin: string
  cyrillic?: string
  style?: 'italic' | 'normal'
}>

const FACES: readonly GuestFace[] = [
  {
    name: 'Anton',
    weights: [400],
    latin: `U+0, U+D, U+20-7E, U+A0-FF, U+131, U+152-153, U+1D5-1D8, U+1DB-1DC, U+1DE-1DF, U+1FA-1FB, U+22A-22D, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+300-304, U+308-30A, U+323, U+327, U+329, U+1E08-1E09, U+1E2E-1E2F, U+1E4C-1E4F, ${LATIN_ACCENTS}, U+2009, U+200B, ${PUNCTUATION}, U+2191, U+2193, U+2212, U+2215`,
  },
  {
    name: 'Inter',
    weights: [400, 500],
    cyrillic: `U+0, ${CYRILLIC}`,
    latin: `U+0, U+20-7E, U+A0-AC, U+AE-FF, U+131, U+152-153, U+1D5-1D8, U+1DB-1DC, U+1DE-1DF, U+1FA-1FB, U+22A-22D, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+300-304, U+308-30A, U+323, U+327, U+1E08-1E09, U+1E2E-1E2F, U+1E4C-1E4F, ${LATIN_ACCENTS}, U+2002, U+2009, U+200B, ${PUNCTUATION}, U+2191, U+2193, U+2212, U+FEFF`,
  },
  {
    name: 'Instrument Serif',
    weights: [400],
    style: 'italic',
    latin:
      'U+20-7E, U+A0-A3, U+A5, U+A7-AB, U+AE-B0, U+B4, U+B6-B8, U+BA-BB, U+BF-FF, U+131, U+152-153, U+2C6, U+2DA, U+2DC, U+300-301, U+303-304, U+308, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2039-203A, U+20AC, U+2122, U+2212',
  },
  {
    name: 'Oswald',
    weights: [700],
    cyrillic: `U+D, ${CYRILLIC}`,
    latin: `U+D, U+20-7E, U+A0-AC, U+AE-FF, U+131, U+152-153, U+1FA-1FB, U+22A-22D, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+300-304, U+308-30A, U+323, ${LATIN_ACCENTS}, ${PUNCTUATION}, U+2212, U+2215`,
  },
  {
    name: 'Lora',
    weights: [400],
    cyrillic: `U+D, ${CYRILLIC}`,
    latin: `U+D, U+20-7E, U+A0-AC, U+AE-FF, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+300-304, U+308-309, U+323, ${LATIN_ACCENTS}, ${PUNCTUATION}, U+2212, U+2215`,
  },
  {
    name: 'Manrope',
    weights: [700],
    cyrillic: 'U+D, U+20, U+A0, U+400-45F, U+490-491, U+2116',
    latin:
      'U+D, U+20-7E, U+A0-FF, U+131, U+152-153, U+2C6, U+2DA, U+2DC, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2039-203A, U+2044, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215',
  },
  {
    name: 'Roboto Condensed',
    weights: [700],
    cyrillic: `U+0, U+D, ${CYRILLIC}`,
    latin: `U+0, U+D, U+20-7E, U+A0-FF, U+131, U+152-153, U+1FA-1FB, U+2BC, U+2C6, U+2DA, U+2DC, U+300-301, U+303, U+309, U+323, ${LATIN_ACCENTS}, U+2002, U+2009, U+200B, ${PUNCTUATION}, U+2212, U+FEFF, U+FFFD`,
  },
  {
    name: 'Ysabeau Office',
    weights: [500, 700],
    cyrillic: CYRILLIC,
    latin: `U+20-7E, U+A0-AC, U+AE-FF, U+131, U+152-153, U+1D5-1D8, U+1DB-1DC, U+1FA-1FB, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+300-304, U+308-30A, U+323, ${LATIN_ACCENTS}, U+2002, U+2009, U+200B, ${PUNCTUATION}, U+2191, U+2193, U+2212`,
  },
]

function fontCss({ name, weights, latin, cyrillic, style = 'normal' }: GuestFace) {
  const family = name.toLowerCase().replaceAll(' ', '-')
  return weights
    .map((weight) => {
      const face = (subset: 'latin' | 'cyrillic', range: string) => `@font-face {
      font-family: 'Guest ${name}';
      font-style: ${style};
      font-display: swap;
      font-weight: ${weight};
      src: url(/fonts/guest-layouts/${family}-${subset}-${weight}-${style}.woff2) format(woff2);
      unicode-range: ${range};
    }`
      const first = cyrillic ? face('cyrillic', cyrillic) : ''
      return first + face('latin', latin)
    })
    .join('')
}

export const GUEST_PRESENTATION_FONTS = FACES.map(fontCss).join('\n')
