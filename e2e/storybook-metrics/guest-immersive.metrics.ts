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

import { expect, test, type Page } from '@playwright/test'
import { accountForStories, type StoryIndexEntry } from '../helpers/story-accounting'
import {
  EXCLUDED_GUEST_STORIES,
  EXCLUDED_GUEST_TITLES,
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

// The receipt can wrap on a phone. A tall Poster has room to centre its
// column, whose height depends on private note eligibility. Neither may
// move the Google action between ratings (ADR 0044).
for (const viewport of [
  { width: 320, height: 640 },
  { width: 1440, height: 1280 },
]) {
  test(`Google stays in place after low and high ratings at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    const position = async (storyId: string, stars: number) => {
      await openStory(page, storyId)
      await expect(
        page.getByRole('img', { name: `${stars} stars`, exact: true }),
      ).toBeVisible()
      const action = page.getByRole('button', { name: /^Continue to Google/ })
      await expect(action).toBeVisible()
      await expect(action).toBeEnabled()
      return action.boundingBox()
    }

    const low = await position('features-guest-immersivepage--poster-after-rating', 2)
    const high = await position(
      'features-guest-immersivepage--poster-after-five-stars',
      5,
    )
    expect(high).toEqual(low)
  })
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
