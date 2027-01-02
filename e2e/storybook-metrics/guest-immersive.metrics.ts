// The guest page's geometry and motion gate (round 4, slice 18, board G9).
// Run with `pnpm test:guest:quality` (it builds Storybook and serves the build),
// or with `pnpm test:storybook:metrics` against the dev server. Either way the
// stories must be rendered by a DEVELOPMENT bundle: their plays read the DOM
// straight after the render, which a production bundle does not flush
// (`scripts/e2e/guest-quality.sh` says why, and builds the right one).
//
// For every story `guest-stories.ts` declares, against Storybook with Tailwind
// compiled, at 320, 375 and 768 px (or its declared fixed width):
//
//   1. every interactive element is >= 44 px on its smaller side (a hidden
//      radio is judged by the label a finger presses, `pane-metrics.ts`);
//   2. neither the page nor any scroller inside it overflows sideways, no shown
//      element reaches past the box that clips it, no run of text reaches past
//      the box that holds it, and the document does not scroll sideways —
//      which is what a word that cannot break (German compounds, a long
//      property name) does to a narrow phone;
//   3. under `prefers-reduced-motion: reduce` nothing on the page transitions or
//      animates (computed style of every element and pseudo-element, and the
//      browser's own list of running animations). The app's global floor in
//      `src/styles.css` makes this pass whatever the guest stylesheets do, so
//      their own answer is a unit test, `immersive/guest-reduced-motion.test.ts`;
//   4. under the same preference a hovered or pressed tile, chip, arrow or photo
//      keeps no transform, and without it they do move (the floor in
//      `src/styles.css` does not touch `transform`, so only the page's own
//      rules can hold it still).
//
// ── How a story is put at a width ───────────────────────────────────────────
//
// The stories draw a phone in a fixed 390 px frame (three stories declare their
// own: footer, response, linktree) and their plays assert against it. So a story
// is opened at 390 px, exactly as its play expects, and only AFTER the play has
// finished is the window set to the width under test and the frame's own width
// set to match. Everything below the frame is then laid out at that width, and
// the viewport units the page uses (`vw`, `dvh`) answer the same window.
// A story with a declared fixed width is opened and measured at that width,
// so its play's viewport assertions remain in force.
//
// ── What this cannot see ────────────────────────────────────────────────────
//
// Stories, not the route: the public route does not render the v3 page until
// slice 19. Chromium only. A layer the harness does not open (the sheet is
// opened by its own stories' plays, so those are measured open).

import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Channel } from 'storybook/internal/channels'
import { formatGuestPlural } from '../../src/contexts/guest/page/ui/public-portal/guest-copy-format'
import type { GuestPageCompositionProps } from '../../src/contexts/guest/page/ui/public-portal/immersive/__fixtures__/guest-page-composition'
import type { GuestPortalCopy } from '../../src/contexts/guest/page/ui/public-portal/language-packs/guest-copy'
import { loadGuestPortalCopy } from '../../src/contexts/guest/page/ui/public-portal/language-packs/load-guest-copy'
import { GUEST_LOCALES } from '../../src/shared/domain/guest-locale'
import {
  contrastRatio,
  MIN_TEXT_CONTRAST,
} from '../../src/shared/domain/portal-field-colour'
import { accountForStories, type StoryIndexEntry } from '../helpers/story-accounting'
import {
  EXCLUDED_GUEST_STORIES,
  EXCLUDED_GUEST_TITLES,
  GUEST_CHECK_PAGES,
  GUEST_PANE_SELECTOR,
  GUEST_STORY_IMPORT_PREFIXES,
  GUEST_STORY_FIXED_WIDTHS,
  GUEST_TARGET_MIN_PX,
  GUEST_VIEWPORT_HEIGHT,
  GUEST_WIDTHS,
  MEASURED_GUEST_STORIES,
} from './guest-stories'
import { measurePane, type PaneOptions } from './pane-metrics'
import { openStory } from './storybook-story'
import { paneViolations } from './verdicts'

/** The width phone stories' plays were written for. */
const STORY_WIDTH = 390
const REDUCED_MOTION_WIDTH = 375

type StorybookIndex = Readonly<{ entries: Readonly<Record<string, StoryIndexEntry>> }>

/**
 * A phone frame is an element with an inline pixel width at least this wide.
 * The stories' stand-ins use inline widths too (a 54 px star), which are
 * content, not frames.
 */
const FRAME_MIN_WIDTH_PX = 300

/**
 * Put every phone frame in the story at `width` and the window to match. A
 * story with no frame (the unavailable page, or a whole page at page height) is
 * already as wide as the window.
 */
async function showAtWidth(page: Page, storyId: string, width: number): Promise<void> {
  await page.setViewportSize({
    width: GUEST_STORY_FIXED_WIDTHS[storyId] ?? STORY_WIDTH,
    height: GUEST_VIEWPORT_HEIGHT,
  })
  await openStory(page, storyId)
  await page.setViewportSize({ width, height: GUEST_VIEWPORT_HEIGHT })
  await page.evaluate(
    async ({ frameWidth, minimum }) => {
      const root = document.getElementById('storybook-root')
      for (const element of Array.from(root?.querySelectorAll<HTMLElement>('*') ?? [])) {
        const inline = /^(\d+(?:\.\d+)?)px$/.exec(element.style.width)
        if (inline !== null && Number(inline[1]) >= minimum) {
          // Resizing the Storybook frame can start a width transition even
          // at the 0.01ms reduced-motion duration. The frame is test equipment.
          // Keep the guest page and every animation check inside it untouched.
          if (element.matches('[data-testid="phone-frame"]')) {
            element.style.transitionProperty = 'none'
          }
          element.style.width = `${frameWidth}px`
        }
      }
      // Two frames: the new width has been laid out and painted.
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      )
      await document.fonts.ready
    },
    { frameWidth: width, minimum: FRAME_MIN_WIDTH_PX },
  )
}

test.describe('declared stories', () => {
  // The list in `guest-stories.ts` is hand-written, so it can drift: a renamed
  // story leaves an id that renders Storybook's "no preview" page, and a NEW
  // story is never loaded at all. `story-accounting.ts` holds the rules.
  test('account for every story under the guest page folders', async ({ request }) => {
    const response = await request.get('/index.json')
    expect(response.ok(), `GET /index.json answered ${response.status()}`).toBe(true)
    const index = (await response.json()) as StorybookIndex
    const result = accountForStories({
      entries: Object.values(index.entries),
      importPrefixes: GUEST_STORY_IMPORT_PREFIXES,
      measured: MEASURED_GUEST_STORIES,
      excludedIds: EXCLUDED_GUEST_STORIES,
      excludedTitles: EXCLUDED_GUEST_TITLES,
    })
    expect(result.missing, 'declared in guest-stories.ts but not a guest story').toEqual(
      [],
    )
    expect(
      result.unaccounted,
      'a guest story that is neither measured nor excluded with a reason',
    ).toEqual([])
    expect(result.contradictions, 'declared under an excluded title').toEqual([])
    expect(result.staleExclusions, 'an excluded title with no guest story').toEqual([])
  })
})

/**
 * What the guest page is judged by that the Inbox pane is not (`PaneOptions`
 * says why each is off by default): its decorative arch may bleed past a
 * hidden-overflow root, a visually hidden star radio is pressed through its
 * label, and a word that runs past its own box is a defect even when the box
 * grew or clipped to hide it.
 */
const GUEST_PANE_OPTIONS: PaneOptions = {
  hiddenRootBleedIsDecorative: true,
  hiddenInputUsesLabel: true,
  textMustFitItsBox: true,
}

async function geometryLinesFor(
  page: Page,
  storyId: string,
  width: number,
  attach?: (report: unknown) => Promise<void>,
): Promise<ReadonlyArray<string>> {
  const report = await measurePane(page, GUEST_PANE_SELECTOR, GUEST_PANE_OPTIONS)
  await attach?.(report)
  return paneViolations(
    {
      storyId,
      width,
      paneSelector: GUEST_PANE_SELECTOR,
      requiresPrimary: false,
      judgesTargets: true,
      minimumPx: GUEST_TARGET_MIN_PX,
    },
    report,
  )
}

for (const storyId of MEASURED_GUEST_STORIES) {
  const fixedWidth = GUEST_STORY_FIXED_WIDTHS[storyId]
  for (const width of fixedWidth === undefined ? GUEST_WIDTHS : [fixedWidth]) {
    test.describe(`geometry at ${width} px`, () => {
      test(storyId, async ({ page }, testInfo) => {
        await showAtWidth(page, storyId, width)
        const lines = await geometryLinesFor(page, storyId, width, (report) =>
          testInfo.attach('pane-metrics.json', {
            body: JSON.stringify(report, null, 2),
            contentType: 'application/json',
          }),
        )
        expect(lines, lines.join('\n')).toEqual([])
      })
    })
  }
}

for (const { story, name } of GUEST_CHECK_PAGES) {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    test(`guest check keeps ${name} in place at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport)
      const property = page.getByText(name, { exact: true })
      await openStory(page, story)
      await expect(property).toBeVisible()
      const position = await property.boundingBox()
      await openStory(page, `${story}-loading`)
      await expect(page.getByRole('status')).toHaveText('Loading…')
      expect(await property.boundingBox()).toEqual(position)
      await openStory(page, `${story}-retry`)
      expect(await property.boundingBox()).toEqual(position)
      const message = await page.getByRole('alert').boundingBox()
      const retry = page.getByRole('button', { name: 'Try again' })
      const button = await retry.boundingBox()
      if (!message || !button) throw new Error('Missing retry message or button')
      expect(button.y - message.y - message.height).toBeGreaterThanOrEqual(18)
      const bottomSpace = await retry.evaluate((action) => {
        const card = action.parentElement
        if (!card) throw new Error('Missing retry card')
        return card.getBoundingClientRect().bottom - action.getBoundingClientRect().bottom
      })
      expect(bottomSpace).toBeLessThan(button.height)
    })
  }
}

for (const { story, width, height } of [
  { story: 'features-guest-immersivepage--poster', width: 1280, height: 720 },
  {
    story: 'features-guest-immersivepage--poster-after-rating',
    width: 1440,
    height: 900,
  },
]) {
  test(`Poster shows accented capitals at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openStory(page, story)
    const name = page.getByText('Hôtel Étoile', { exact: true })
    const top = await name.evaluate((element) => {
      // Accents can extend above the line box. Measure the painted top from
      // a zero-height inline element on the first line's baseline.
      const probe = document.createElement('span')
      probe.style.display = 'inline-block'
      element.prepend(probe)
      const baseline = probe.getBoundingClientRect().bottom
      probe.remove()
      const { fontSize, fontFamily, fontWeight } = getComputedStyle(element)
      const context = document.createElement('canvas').getContext('2d')
      if (!context) throw new Error('Missing text metrics')
      context.font = `${fontWeight} ${fontSize} ${fontFamily}`
      return baseline - context.measureText('HÔTEL ÉTOILE').actualBoundingBoxAscent
    })
    expect(top).toBeGreaterThanOrEqual(0)
  })
}

// Read the actual backdrop, including the photo and any paper behind the label.
// Shift only the logo artwork out of its box so its backing stays in the sample.
async function paintedContrast(label: Locator) {
  const background = await label.screenshot({
    style: `
      * { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }
      .ih-logo { object-position: -100vw 0 !important; }
    `,
  })
  const samples = await label.evaluate(async (element, png) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const canvas = document.createElement('canvas').getContext('2d')
    if (!canvas) throw new Error('Missing canvas for contrast check')
    const colour = () =>
      '#' +
      Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3), (channel) =>
        channel.toString(16).padStart(2, '0'),
      ).join('')
    // A wrapping label can cross a gradient. Sample both ends and the centre
    // of each line of text, excluding icons and screen-reader-only hints.
    const range = document.createRange()
    const box = element.getBoundingClientRect()
    if (element instanceof HTMLImageElement) {
      range.selectNode(element)
      canvas.fillStyle = 'white'
    } else {
      const text = Array.from(element.childNodes).find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      )
      if (!text) throw new Error('Missing label text')
      range.selectNodeContents(text)
      canvas.fillStyle = getComputedStyle(element).color
    }
    return Array.from(range.getClientRects()).flatMap((line) =>
      [0.05, 0.5, 0.95].map((fraction) => {
        const x = (line.left - box.left + line.width * fraction) / box.width
        const y = (line.top - box.top + line.height / 2) / box.height
        canvas.drawImage(
          image,
          -Math.floor(image.width * x),
          -Math.floor(image.height * y),
        )
        const paper = colour()
        canvas.fillRect(0, 0, 1, 1)
        return { ink: colour(), paper }
      }),
    )
  }, background.toString('base64'))
  if (!samples.length) throw new Error('No visible label')
  return Math.min(...samples.map(({ ink, paper }) => contrastRatio(ink, paper) ?? 0))
}

async function openOnWhiteCover(page: Page, story: string) {
  await openStory(page, `features-guest-immersivepage--${story}`)
  await page.locator('img.ih-hero__image').evaluate(async (image: HTMLImageElement) => {
    const white =
      '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="white"/></svg>'
    image.src = `data:image/svg+xml,${encodeURIComponent(white)}`
    await image.decode()
  })
}

for (const layout of ['heritage', 'poster']) {
  test(`${layout} keeps a light logo and welcome line readable on a white cover`, async ({
    page,
  }) => {
    await openOnWhiteCover(page, `${layout}-with-logo`)
    for (const width of [390, 840, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      const logo = page.locator('img.ih-logo')
      await expect(logo).toBeVisible()
      expect
        .soft(await paintedContrast(logo), `logo at ${width}px`)
        .toBeGreaterThanOrEqual(3)
      const welcome = page.locator('.ih-title__kicker')
      expect
        .soft(await paintedContrast(welcome), `welcome at ${width}px`)
        .toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
    }
  })
}

for (const state of ['direct-google', 'after-rating', 'google-unavailable']) {
  test(`Heritage keeps the ${state} Google card readable on a white cover`, async ({
    page,
  }) => {
    await openOnWhiteCover(page, `heritage-${state}`)
    for (const width of [840, 1024, 1440]) {
      await page.setViewportSize({ width, height: 768 })
      const body = page.locator('.ih-google-card .ih-card-body')
      expect
        .soft(await paintedContrast(body), `Google card at ${width}px`)
        .toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
      if (state !== 'google-unavailable') {
        const hint = page.locator('.ih-google-card .ih-hint')
        expect
          .soft(await paintedContrast(hint), `Google hint at ${width}px`)
          .toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
      }
    }
  })
}

test('Studio keeps Change readable on a dark field and white cover on phones', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openOnWhiteCover(page, 'studio-dark-field-after-rating')
  const change = page.locator('.ih-receipt .ih-text-button')
  expect(await paintedContrast(change)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
})

for (const layout of ['heritage', 'poster', 'studio']) {
  test(`${layout} keeps the Google error readable on a white cover`, async ({ page }) => {
    await openOnWhiteCover(page, `${layout}-google-failed`)
    for (const width of [390, 840, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      const message = page.locator('.ih-google-card .ih-banner span')
      expect
        .soft(await paintedContrast(message), `Google error at ${width}px`)
        .toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
    }
  })
}

// The photo shade depends on the chosen page colour. At 932px the wrapping
// Heritage welcome line reaches farther into the fade than at 840 or 1024px.
for (const layout of ['heritage', 'poster', 'studio']) {
  for (const state of ['after-rating', 'after-start-over']) {
    test(`${layout} keeps ${state} text readable on a light field and white cover`, async ({
      page,
    }) => {
      await openOnWhiteCover(page, `${layout}-light-field-${state}`)
      const labels =
        state === 'after-rating'
          ? [
              '.ih-receipt .ih-text-button',
              '.ih-google-card .ih-card-body',
              '.ih-google-card .ih-hint',
            ]
          : ['.ih-title__kicker', '.ih-yr__ready']
      for (const width of [390, 840, 932, 1024, 1440]) {
        await page.setViewportSize({ width, height: 844 })
        for (const selector of labels) {
          expect
            .soft(
              await paintedContrast(page.locator(selector)),
              `${selector} at ${width}px`,
            )
            .toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
        }
      }
    })
  }
}

for (const layout of ['poster', 'studio', 'heritage']) {
  for (const state of ['loading', 'retry', 'ratings-unavailable']) {
    test(`${layout} keeps the ${state} message readable on a white cover`, async ({
      page,
    }) => {
      await openOnWhiteCover(page, `${layout}-${state}`)
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 1024, height: 768 },
      ]) {
        await page.setViewportSize(viewport)
        const check = async (selector: string, minimum = MIN_TEXT_CONTRAST) => {
          const ratio = await paintedContrast(page.locator(selector))
          expect
            .soft(ratio, `${selector} at ${viewport.width}px`)
            .toBeGreaterThanOrEqual(minimum)
        }
        await check('.ih-notice .ih-card-body')
        await check('.ih-title__name', 3)
        await check('.ih-title__kicker')
        if (state === 'ratings-unavailable' && layout !== 'poster')
          await check('.ih-wordmark')
      }
    })
  }
}

for (const state of ['after-removal', 'ratings-unavailable']) {
  test(`Poster keeps privacy readable with an empty header (${state})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await openStory(page, `features-guest-immersivepage--poster-${state}`)
    await expect(page.getByRole('status')).toBeVisible()
    const privacy = page.getByRole('link', { name: /^Privacy notice/ })
    expect(await paintedContrast(privacy)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
  })
}

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
]) {
  test(`Studio keeps start over readable after removal at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await openStory(page, 'features-guest-immersivepage--studio-after-removal')
    const action = page.getByRole('button', { name: 'Start over on this device' })
    expect(await paintedContrast(action)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
    expect(
      await paintedContrast(page.getByText('Shared phone or tablet?')),
    ).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
  })
}

// Use Storybook's controls to render all the receipts in one visit to each
// layout. The router decorator can keep the previous page after an args
// update. Remount so each measurement starts with a fresh guest page.
async function showGuestReceipt(
  page: Page,
  storyId: string,
  updatedArgs: GuestPageCompositionProps,
) {
  await page.evaluate(
    async ({ storyId, updatedArgs }) => {
      const channel = (window as Window & { __STORYBOOK_ADDONS_CHANNEL__?: Channel })
        .__STORYBOOK_ADDONS_CHANNEL__
      if (!channel) throw new Error('Missing Storybook controls channel')
      await new Promise<void>((done) => {
        channel.once('storyArgsUpdated', () => done())
        channel.emit('updateStoryArgs', { storyId, updatedArgs })
      })
      await new Promise<void>((done, fail) => {
        channel.once('storyFinished', ({ status }) => {
          if (status === 'success') done()
          else fail(new Error(`${storyId} could not render the receipt`))
        })
        channel.emit('forceRemount', { storyId })
      })
      await document.fonts.ready
      // Playwright's trial click may have scrolled the previous receipt.
      window.scrollTo({ top: 0, behavior: 'instant' })
    },
    { storyId, updatedArgs },
  )
}

async function checkGooglePositions(
  page: Page,
  storyId: string,
  pack: GuestPortalCopy,
  withPhoto: boolean,
) {
  const main = page.getByRole('main')
  const { locale } = pack
  const surface = withPhoto ? 'photo' : 'field'
  const action = main.getByRole('button', {
    name: `${pack.copy.googleAction} ${pack.copy.googleOpensLabel}`,
    exact: true,
  })
  const position = async (rating: 1 | 2 | 3 | 4 | 5) => {
    await showGuestReceipt(page, storyId, {
      pack,
      withPhoto,
      state: { kind: 'rated', rating },
    })
    await expect(main).toHaveAttribute('lang', locale)
    await expect(main).toHaveAttribute('data-ih-surface', surface)
    const name = formatGuestPlural(pack.plurals.ratingStars, rating, locale)
    await expect(main.getByRole('img', { name, exact: true })).toBeVisible()
    await expect(action).toBeVisible()
    await expect(action).toBeEnabled()
    const box = await action.boundingBox()
    if (!box) throw new Error('Missing Google button')
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(GUEST_TARGET_MIN_PX)
    await action.click({ trial: true })
    return box
  }
  const first = await position(1)
  for (const rating of [2, 3, 4, 5] as const) {
    expect(await position(rating), `${rating} stars vs 1 star`).toEqual(first)
  }
}

// Neither a wrapping receipt nor private note eligibility may move the
// Google action between ratings (ADR 0044).
for (const layout of ['heritage', 'poster', 'studio']) {
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 1440, height: 1280 },
  ]) {
    test(`Google stays in place across ratings for ${layout} at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport)
      const storyId = `features-guest-immersivepage--${layout}`
      await openStory(page, storyId)
      const main = page.getByRole('main')
      await expect(main).toHaveAttribute('data-ih-layout', layout)

      for (const locale of GUEST_LOCALES) {
        const pack = await loadGuestPortalCopy(locale)
        for (const withPhoto of [true, false]) {
          const surface = withPhoto ? 'photo' : 'field'
          await test.step(`${locale} on ${surface}`, async () => {
            await checkGooglePositions(page, storyId, pack, withPhoto)
          })
        }
      }
    })
  }
}

/**
 * Switches off everything that lets a long word wrap or hyphenate, which is
 * what the page's own `overflow-wrap: break-word` and `hyphens: auto` (and the
 * response section's `hyphens: manual`) do for a German compound.
 */
const WORDS_CANNOT_BREAK =
  '.ih-root * { overflow-wrap: normal !important; hyphens: manual !important; }'

// The gate's own proof. A block element's box stays its container's width
// while its text runs past it, so neither the page's `scrollWidth` (the arch
// bleeds, `hiddenRootBleedIsDecorative`) nor a comparison of element boxes sees
// it; only the text itself does. A tile label and a rating word are the two
// places the page puts a word in a box that does not grow to fit it.
test.describe('a word that overflows its own element', () => {
  const CASES = [
    {
      storyId: 'features-guest-immersivelinktree--long-words-at-three-twenty',
      width: 320,
      culprit: 'ih-tile__label',
    },
    {
      storyId: 'features-guest-immersivepage--german-long-words',
      width: 320,
      culprit: 'Verbesserungsbedürftig',
    },
  ] as const
  for (const { storyId, width, culprit } of CASES) {
    test(`is reported: ${storyId} @ ${width} px`, async ({ page }) => {
      await showAtWidth(page, storyId, width)
      expect(await geometryLinesFor(page, storyId, width)).toEqual([])
      await page.addStyleTag({ content: WORDS_CANNOT_BREAK })
      const lines = await geometryLinesFor(page, storyId, width)
      const reported = lines.filter((line) => line.includes(culprit))
      expect(reported, lines.join('\n')).not.toEqual([])
    })
  }
})

type MotionFinding = Readonly<{ element: string; what: string }>

/**
 * A duration at or under this is no motion. `src/styles.css` answers
 * `prefers-reduced-motion: reduce` by flooring every transition and animation
 * duration to 0.01 ms (and the iteration count to 1) with `!important`, which
 * is how the app stops motion without enumerating it; the guest page's own
 * `transition: none` rules come on top. 1 ms is a hundred times that floor and
 * far below anything the eye can follow.
 */
const NO_MOTION_SECONDS = 0.001

/**
 * Runs in the iframe. Every element under the story root, and its `::before`
 * and `::after`, whose computed style still asks for a transition or an
 * animation; and every animation the browser reports as running.
 */
function motionInPage(floor: number): ReadonlyArray<MotionFinding> {
  const root = document.getElementById('storybook-root')
  if (root === null) return [{ element: '#storybook-root', what: 'is missing' }]
  const seconds = (list: string): number[] =>
    list.split(',').map((part) => Number.parseFloat(part))
  const describe = (el: Element, pseudo: string): string => {
    const classes = (el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean)
    return `<${el.tagName.toLowerCase()}${classes.length > 0 ? `.${classes.slice(0, 2).join('.')}` : ''}>${pseudo}`
  }
  const found: MotionFinding[] = []
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const pseudo of ['', '::before', '::after']) {
      const style = getComputedStyle(el, pseudo === '' ? null : pseudo)
      const transitions = seconds(style.transitionDuration)
      const delays = seconds(style.transitionDelay)
      const moves =
        style.transitionProperty !== 'none' &&
        transitions.some((value, index) => value > floor || (delays[index] ?? 0) > floor)
      if (moves) {
        found.push({
          element: describe(el, pseudo),
          what: `transitions ${style.transitionProperty} over ${style.transitionDuration}`,
        })
      }
      const animations = seconds(style.animationDuration)
      if (style.animationName !== 'none' && animations.some((value) => value > floor)) {
        found.push({
          element: describe(el, pseudo),
          what: `animates ${style.animationName} over ${style.animationDuration}`,
        })
      }
    }
  }
  for (const animation of document.getAnimations()) {
    if (animation.playState !== 'running') continue
    // A style that changes as the reading is taken runs for the floored 0.01 ms.
    const ends = Number(animation.effect?.getComputedTiming().endTime ?? Infinity)
    if (ends <= floor * 1000) continue
    const target = (animation.effect as KeyframeEffect | null)?.target
    found.push({
      element: target instanceof Element ? describe(target, '') : '(no target)',
      what: `is running ${animation.constructor.name} ${(animation as CSSAnimation).animationName ?? (animation as CSSTransition).transitionProperty ?? ''}`.trim(),
    })
  }
  return found
}

for (const storyId of MEASURED_GUEST_STORIES) {
  const width = GUEST_STORY_FIXED_WIDTHS[storyId] ?? REDUCED_MOTION_WIDTH
  test.describe(`reduced motion at ${width} px`, () => {
    test(storyId, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await showAtWidth(page, storyId, width)
      const findings = await page.evaluate(motionInPage, NO_MOTION_SECONDS)
      const lines = findings.map(
        (finding) =>
          `${storyId}: ${finding.element} ${finding.what} although the guest asked for reduced motion`,
      )
      expect(lines, lines.join('\n')).toEqual([])
    })
  })
}

/** Stories whose tiles, arrows, photos and chips answer a hover or a press by moving. */
const PRESS_MOTION_STORIES: ReadonlyArray<string> = [
  'features-guest-immersivelinktree--before-a-rating',
  'features-guest-immersiveheader--g-01-header-and-title',
]

const PRESSABLE = '.ih-tile, .ih-glass--tile, .ih-glass--chip'
const MOVING_PARTS = '.ih-tile__arrow, .ih-tile__image'

/**
 * The transform of every pressable thing, and of the arrow and photo inside
 * it, while the pointer is on it (`hover`) or held down (`press`).
 */
async function transformsUnderPointer(
  page: Page,
  mode: 'hover' | 'press',
): Promise<ReadonlyArray<string>> {
  const found: string[] = []
  const count = await page.locator(PRESSABLE).count()
  for (let index = 0; index < count; index += 1) {
    const target = page.locator(PRESSABLE).nth(index)
    await target.scrollIntoViewIfNeeded()
    await target.hover()
    if (mode === 'press') await page.mouse.down()
    found.push(
      ...(await target.evaluate((element, parts) => {
        const own = [element, ...Array.from(element.querySelectorAll(parts))]
        return own.map((part) => getComputedStyle(part).transform)
      }, MOVING_PARTS)),
    )
    if (mode === 'press') {
      // Let go away from the target, so the press is not a tap that navigates.
      await page.mouse.move(0, 0)
      await page.mouse.up()
    }
  }
  return found
}

test.describe('press and hover motion', () => {
  for (const storyId of PRESS_MOTION_STORIES) {
    for (const mode of ['hover', 'press'] as const) {
      test(`${storyId}: ${mode} moves nothing under reduced motion`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await showAtWidth(page, storyId, REDUCED_MOTION_WIDTH)
        const transforms = await transformsUnderPointer(page, mode)
        expect(transforms.length).toBeGreaterThan(0)
        expect(transforms.filter((value) => value !== 'none')).toEqual([])
      })
    }
  }

  // Without the preference the same pointer does move things, so the check
  // above is measuring a real effect and not an element that never moves.
  test('the same hover and press do move tiles and chips otherwise', async ({ page }) => {
    const moved: string[] = []
    for (const storyId of PRESS_MOTION_STORIES) {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await showAtWidth(page, storyId, REDUCED_MOTION_WIDTH)
      for (const mode of ['hover', 'press'] as const) {
        const transforms = await transformsUnderPointer(page, mode)
        moved.push(...transforms.filter((value) => value !== 'none'))
      }
    }
    expect(moved.length).toBeGreaterThan(0)
  })
})
