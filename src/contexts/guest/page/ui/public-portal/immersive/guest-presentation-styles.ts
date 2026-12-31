import { GUEST_PRESENTATION_FONTS } from './guest-presentation-fonts'

// The same shell can be a narrow editor preview or a full page. All breakpoints
// are relative to that shell. Only v4 mounts these scoped presentation rules.
export const GUEST_PRESENTATION_CSS = `
${GUEST_PRESENTATION_FONTS}
.ih-root[data-ih-layout] {
  container: guest / inline-size;
  --ih-gutter: max(16px, env(safe-area-inset-left), env(safe-area-inset-right));
  --ih-safe-top: env(safe-area-inset-top, 0px);
  --ih-safe-bottom: env(safe-area-inset-bottom, 0px);
  --ih-arrow: url('/guest/arrow-right.svg');
  --ih-arrow-size: 18px;
  overflow-wrap: anywhere;
}
.ih-root[data-ih-layout] .ih-column {
  padding: var(--ih-safe-top) var(--ih-gutter) var(--ih-safe-bottom);
  max-width: 528px;
}
.ih-root[data-ih-layout] .ih-cover {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: -1;
}
.ih-root[data-ih-layout] .ih-hero { height: 100%; }
.ih-root[data-ih-layout] .ih-hero__image { mask: none; }
.ih-root[data-ih-layout] .ih-hero__scrim { display: none; }
.ih-root[data-ih-layout] .ih-hero::after {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--ih-shade);
}
.ih-root[data-ih-layout] .ih-header { height: 72px; padding: 0 2px; }
.ih-root[data-ih-layout] .ih-chip {
  padding-inline: 10px;
  gap: 6px;
  min-width: 84px;
  justify-content: center;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: 0;
  background: color-mix(in srgb, var(--ih-field) 82%, transparent);
}
.ih-root[data-ih-layout] .ih-title { margin: 0; gap: 4px; }
.ih-root[data-ih-layout] .ih-title__name { max-width: 100%; hyphens: manual; }
.ih-root[data-ih-layout] .ih-title__kicker { font-size: 14px; line-height: 18px; letter-spacing: .24em; }
.ih-root[data-ih-layout] .ih-response { margin-top: 18px; }
/* Loading, retry and response notices can land anywhere on the photo. */
.ih-root[data-ih-layout] .ih-notice { --ih-glass-bg: var(--ih-glass-solid); }
/* The glass and the accent tint both lift the page colour. Limit the tint
   over an opaque backing so the small print also reads on a light field. */
.ih-root[data-ih-layout] .ih-google-card {
  --ih-glass-bg: var(--ih-glass-solid);
  background-image: linear-gradient(
    160deg,
    color-mix(in srgb, var(--ih-accent) 10%, transparent),
    color-mix(in srgb, var(--ih-accent) 5%, transparent)
  );
}
.ih-root[data-ih-layout] .ih-google-card .ih-hint { color: rgb(255 255 255 / 88%); }
/* Keep the accent border. Error text needs the same contrast as the card
   it belongs to, including the dark ink on paper rating cards. */
.ih-root[data-ih-layout] .ih-banner { color: inherit; background: transparent; }
/* Keep Google in place when the rating word wraps or Change expires.
   The receipt needs one text line, its row gap and the 44px Change target. */
.ih-root[data-ih-layout] .ih-receipt { container: receipt / inline-size; }
.ih-root[data-ih-layout] .ih-receipt__line { min-height: 44px; align-content: center; }
@container receipt (max-width: 400px) {
  .ih-root[data-ih-layout] .ih-receipt__line { min-height: calc(1lh + 2px + 44px); }
}
.ih-root[data-ih-layout] .ih-rating-card .ih-card-title { margin: 0 0 18px; }
.ih-root[data-ih-layout] .ih-rating-card .ih-rating-form { gap: 20px; }
.ih-root[data-ih-layout] .ih-rating-card .ih-button { box-shadow: none; gap: 11px; }
.ih-root[data-ih-layout] .ih-star { min-width: min(54px, 20%); }
.ih-root[data-ih-layout] .ih-star__glyph { color: var(--ih-star-ink, var(--ih-accent)); }
.ih-root[data-ih-layout] .ih-scale {
  font-size: 14px;
  line-height: 20px;
  color: var(--ih-note, inherit);
  align-items: start;
  padding: 4px 0 0;
  gap: 4px;
}
.ih-root[data-ih-layout] .ih-scale .ih-scale__word {
  font: 600 16px/20px var(--ih-body);
  color: inherit;
  min-height: 20px;
  max-width: 35cqw;
  font-style: normal;
}
.ih-root[data-ih-layout] .ih-privacy {
  font-size: 14px;
  line-height: 20px;
  hyphens: manual;
  margin-top: 18px;
  color: var(--ih-note, inherit);
}
.ih-root[data-ih-layout] .ih-footer {
  margin-top: 36px;
  padding: 0 4px 10px;
  font-size: 14px;
  line-height: 20px;
  color: var(--ih-note, inherit);
  --ih-link-colour: inherit;
}
.ih-root[data-ih-layout] .ih-footer__text, .ih-root[data-ih-layout] .ih-footer__made {
  color: inherit;
  max-width: none;
  line-height: inherit;
}
.ih-root[data-ih-layout] .ih-footer__notice {
  display: grid;
  hyphens: manual;
  grid-template-columns: minmax(0, 1fr) minmax(86px, min-content);
  gap: 20px;
  text-align: start;
  margin-bottom: 26px;
}
.ih-root[data-ih-layout] .ih-footer__row { padding: 0; gap: 0 8px; }
.ih-root[data-ih-layout] .ih-footer__link {
  --ih-link-colour: inherit;
  --ih-link-hover-colour: inherit;
  padding: 0;
  font-weight: inherit;
}
.ih-root[data-ih-layout] .ih-footer__ack { color: inherit; }
.ih-root[data-ih-layout] .ih-footer__ack-pill { min-height: 44px; }
.ih-root[data-ih-layout] .ih-tile__icon { background: none; width: auto; height: auto; color: var(--ih-accent); }
.ih-root[data-ih-layout] .ih-tile__icon svg { width: 20px; height: 20px; }
.ih-root[data-ih-layout] .ih-tile__label { font-size: 16px; line-height: 20px; }

/* Use the supplied outlines on empty choices. The native radio group,
   selected glyph and focus target are the existing shared controls. */
@supports (mask-image: url('')) and selector(:has(*)) {
  .ih-root[data-ih-layout] .ih-star__glyph[data-filled=false],
  .ih-root[data-ih-layout] .ih-chip svg,
  .ih-root[data-ih-layout] .ih-privacy svg,
  .ih-root[data-ih-layout]:not([data-ih-layout=poster]) .ih-tile--icon .ih-tile__arrow { display: none; }
  .ih-root[data-ih-layout] .ih-star:has([data-filled=false])::before,
  .ih-root[data-ih-layout] .ih-chip::before,
  .ih-root[data-ih-layout] .ih-chip::after,
  .ih-root[data-ih-layout] .ih-rating-card .ih-button::after,
  .ih-root[data-ih-layout=heritage] .ih-privacy::before,
  .ih-root[data-ih-layout]:not([data-ih-layout=poster]) .ih-tile--icon .ih-tile__top::after {
    content: '';
    flex: none;
    width: var(--size);
    height: var(--size);
    background-color: currentColor;
    mask: var(--icon) center no-repeat;
  }
  .ih-root[data-ih-layout] .ih-star::before {
    --size: var(--ih-star-size);
    --icon: var(--ih-star);
    color: var(--ih-star-ink, var(--ih-accent));
  }
  .ih-root[data-ih-layout] .ih-chip::before { --size: 16px; --icon: url('/guest/globe.svg'); }
  .ih-root[data-ih-layout] .ih-chip::after { --size: 15px; --icon: url('/guest/chevron-down.svg'); }
  .ih-root[data-ih-layout] .ih-rating-card .ih-button::after { --size: var(--ih-arrow-size); --icon: var(--ih-arrow); }
  .ih-root[data-ih-layout=heritage] .ih-privacy::before { --size: 15px; --icon: url('/guest/lock-keyhole.svg'); }
  .ih-root[data-ih-layout] .ih-tile--icon .ih-tile__top::after {
    --size: 17px;
    --icon: url('/guest/arrow-up-right.svg');
    margin-left: auto;
    transform: rotate(-45deg);
  }
}

/* Heritage */
.ih-root[data-ih-layout=heritage] {
  --ih-star: url('/guest/heritage-icon-star.svg');
  --ih-star-size: 34px;
  --ih-note: color-mix(in srgb, var(--ih-text) 89%, var(--ih-field));
}
.ih-root[data-ih-layout=heritage] .ih-cover {
  height: calc(var(--ih-safe-top) + 282px);
  /* Reach the solid field just before the welcome line at 126px. */
  --ih-shade: linear-gradient(transparent 28%, var(--ih-field) 44%);
}
.ih-root[data-ih-layout=heritage] .ih-cover--field {
  background: url('/guest/heritage-arches-app-motif.svg') top center no-repeat;
}
.ih-root[data-ih-layout=heritage]:has(.ih-wordmark,.ih-logo) .ih-hero::after {
  background: linear-gradient(rgb(0 0 0 / 56%) calc(72px + var(--ih-safe-top)), transparent calc(110px + var(--ih-safe-top))), var(--ih-shade);
}
.ih-root[data-ih-layout=heritage] .ih-title { margin-top: 54px; }
.ih-root[data-ih-layout=heritage] .ih-chip,
.ih-root[data-ih-layout=heritage] .ih-tile__label { font-family: 'Guest Ysabeau Office', var(--ih-body); }
.ih-root[data-ih-layout=heritage] .ih-title__kicker {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 100%;
  font-family: 'Guest Ysabeau Office', var(--ih-body);
  font-weight: 700;
}
.ih-root[data-ih-layout=heritage] .ih-title__kicker::before,
.ih-root[data-ih-layout=heritage] .ih-title__kicker::after {
  flex: none;
  content: '';
  width: 32px;
  height: 1px;
  background: currentColor;
  opacity: .48;
}
.ih-root[data-ih-layout=heritage] .ih-title__name { font-size: clamp(38px, 12.8cqw, 50px); letter-spacing: -.035em; }
.ih-root[data-ih-layout=heritage] .ih-rating-card {
  padding: 26px clamp(8px, calc(16cqw - 43.4px), 29px) 20px;
  border-radius: 24px;
  background: linear-gradient(160deg, #ffffff17, #ffffff09), color-mix(in srgb, var(--ih-field) 95%, transparent);
  box-shadow: 0 10px 24px #0001;
}
.ih-root[data-ih-layout=heritage] .ih-rating-card .ih-card-title { font-size: 30px; line-height: 36px; letter-spacing: -.035em; }
.ih-root[data-ih-layout=heritage] .ih-rating-card .ih-button {
  border-radius: 24px;
  font: 700 18px/22px 'Guest Ysabeau Office', var(--ih-body);
}
.ih-root[data-ih-layout=heritage] .ih-privacy { font-size: 16px; gap: 10px; }
.ih-root[data-ih-layout=heritage] .ih-scale { padding-top: 7px; }
.ih-root[data-ih-layout=heritage] .ih-linktree { margin-top: 17px; }
.ih-root[data-ih-layout=heritage] .ih-linktree__grid { gap: 12px; }
.ih-root[data-ih-layout=heritage] .ih-tile { min-height: 99px; border-radius: 18px; }
.ih-root[data-ih-layout=heritage] .ih-tile--icon { padding: 15px 16px; background: linear-gradient(#ffffff15, #ffffff09); }
.ih-root[data-ih-layout=heritage] .ih-tile__top { align-items: center; }
.ih-root[data-ih-layout=heritage] .ih-tile__label { font-size: 17px; }
.ih-root[data-ih-layout=heritage] .ih-footer { line-height: 18px; }
.ih-root[data-ih-layout=heritage] .ih-footer__ack-pill { padding-inline: 24px; background: #ffffff09; }
.ih-root[data-ih-layout=heritage] .ih-footer__row { padding-top: 5px; border-top: 1px solid #ffffff30; }
.ih-root[data-ih-layout=heritage] .ih-footer__made { font-weight: 600; }
@container guest (min-width: 840px) {
  .ih-root[data-ih-layout=heritage] .ih-cover {
    height: 100%;
    /* The heading and cards start at a fixed inset, even on a tall page. */
    --ih-shade: radial-gradient(ellipse 52% 420px at 50% 180px, var(--ih-field) 60%, transparent), linear-gradient(transparent, var(--ih-field) 640px);
  }
  .ih-root[data-ih-layout=heritage] .ih-column { padding: calc(140px + var(--ih-safe-top)) 0 var(--ih-safe-bottom); max-width: 496px; }
  .ih-root[data-ih-layout=heritage] .ih-header { position: absolute; top: calc(26px + var(--ih-safe-top)); right: calc(50% - 50cqw + 32px); height: 44px; width: calc(50cqw - 48px); }
  .ih-root[data-ih-layout=heritage] .ih-footer__link {
    position: absolute;
    top: calc(26px + var(--ih-safe-top));
    left: calc(50% - 50cqw + 32px);
    padding: 0 18px;
    border-radius: 24px;
    background: var(--ih-field);
  }
  .ih-root[data-ih-layout=heritage] .ih-title { margin: 0 -12cqw 10px; }
  /* Keep the welcome line over the dark centre, plus 32px of rule and 12px of gap on each side. */
  .ih-root[data-ih-layout=heritage] .ih-title__kicker { max-width: calc(35cqw + 88px); }
  .ih-root[data-ih-layout=heritage] .ih-title__name { font-size: 72px; }
  .ih-root[data-ih-layout=heritage] .ih-rating-card { padding: 28px 29px; }
  .ih-root[data-ih-layout=heritage] .ih-rating-card .ih-card-title { font-size: 33px; line-height: 40px; }
  .ih-root[data-ih-layout=heritage] .ih-footer__row { padding-top: 28px; }
  .ih-root[data-ih-layout=heritage] .ih-footer__made { margin-inline: auto; }
}

/* Paper and studio use a less ornamented header and footer. */
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) {
  --ih-body: 'Guest Inter', system-ui, sans-serif;
  --ih-gutter: max(var(--ih-inset), env(safe-area-inset-left), env(safe-area-inset-right));
}
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-header { z-index: 1; }
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-chip { border-color: currentColor; }
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-title { align-items: start; text-align: left; }
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-title__name { order: -1; }
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-title__kicker { text-shadow: none; }
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-rating-card {
  background: none;
  border: none;
  border-radius: 0;
  padding: 0;
  box-shadow: none;
  backdrop-filter: none;
}
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-tile {
  min-height: 46px;
  padding: 8px 4px;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: none;
  border: none;
  border-radius: 0;
  backdrop-filter: none;
}
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-tile__image {
  position: static;
  flex: none;
  width: 40px;
  height: 40px;
}
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-tile__text {
  margin: 0;
  padding: 0;
  background: none;
}
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) :is(.ih-tile__icon, .ih-tile__label, .ih-tile__line, .ih-linktree__title) { color: inherit; }
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-footer__ack-pill {
  border: none;
  padding: 0;
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 3px;
  justify-content: center;
  width: 100%;
}
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) .ih-footer__link { --ih-link-decoration: none; }
.ih-root:is([data-ih-layout=poster],[data-ih-layout=studio]) :is(.ih-footer,.ih-linktree) :focus-visible { outline-color: currentColor; }

/* Poster. Size the receipt to the real content, including translated labels. */
.ih-root[data-ih-layout=poster] {
  --ih-inset: 16px;
  --ih-paper: #fff9e9;
  --ih-star: url('/guest/poster-icon-star.svg');
  --ih-star-size: 29px;
  --ih-arrow: url('/guest/poster-icon-arrow-right.svg');
  --ih-arrow-size: 21px;
  --ih-display: 'Guest Oswald', 'Guest Roboto Condensed', sans-serif;
}
.ih-root[data-ih-layout=poster] .ih-column { --ih-pad: clamp(8px, calc(16cqw - 43.4px), 24px); }
/* A wrapped property name can reach past the gradient. Keep its cream
   lettering above 3:1 even on a white photo. */
.ih-root[data-ih-layout=poster] .ih-cover {
  height: calc(var(--ih-safe-top) + 274px);
  --ih-shade: linear-gradient(color-mix(in srgb, var(--ih-field) 80%, transparent), rgb(0 0 0 / 46%) 62%);
}
.ih-root[data-ih-layout=poster] .ih-header { height: 86px; }
.ih-root[data-ih-layout=poster] .ih-title { gap: 0; }
.ih-root[data-ih-layout=poster] .ih-title__name {
  padding: 8px 4px 18px;
  min-height: 150px;
  font: 400 clamp(36px, 15.4cqw, 60px)/1.2 'Guest Anton', var(--ih-display);
  letter-spacing: -.019em;
  text-transform: uppercase;
  color: var(--ih-paper);
}
.ih-root[data-ih-layout=poster] .ih-header:not(:has(.ih-wordmark,.ih-logo)) + * .ih-title__name {
  margin-top: -86px;
  min-height: 236px;
  padding-right: 100px;
}
.ih-root[data-ih-layout=poster] .ih-title .ih-title__kicker {
  width: 100%;
  border-radius: 3px 3px 0 0;
  text-align: center;
  color: var(--ih-ink);
  padding: 17px var(--ih-pad) 6px;
  background: var(--ih-paper);
  font: 700 14px/18px 'Guest Roboto Condensed', sans-serif;
  letter-spacing: .11em;
}
.ih-root[data-ih-layout=poster] .ih-title__kicker::before {
  content: '';
  display: block;
  border-top: 2px solid var(--ih-field);
  border-bottom: 1px solid var(--ih-field);
  height: 6px;
  margin-bottom: 5px;
}
.ih-root[data-ih-layout=poster] .ih-response { margin: 0; }
.ih-root[data-ih-layout=poster] .ih-response:not([data-ih-response=arrival]) {
  padding: 16px 0;
  background: var(--ih-field);
}
.ih-root[data-ih-layout=poster] [data-ih-response=arrival] .ih-yr__ready { color: var(--ih-field); }
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-banner { border-color: currentColor; }
.ih-root[data-ih-layout=poster] .ih-response[data-ih-response=arrival] {
  padding: 0 var(--ih-pad) 20px;
  background: var(--ih-paper);
  color: var(--ih-field);
  --ih-star-ink: var(--ih-field);
  --ih-note: #774c32;
  --ih-accent-text: var(--ih-ink);
}
.ih-root[data-ih-layout=poster] .ih-column:not(:has(.ih-title__kicker)) [data-ih-response=arrival] { padding-top: 22px; }
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-card-title {
  color: inherit;
  font: 700 31px/39px var(--ih-display);
  letter-spacing: -.015em;
  text-transform: uppercase;
  margin-bottom: 20px;
}
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-stars { outline: 1.5px solid currentColor; outline-offset: -1.5px; }
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-star { flex: 1; border-radius: 0; height: 60px; }
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-star + .ih-star { border-left: 1px dashed currentColor; }
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-star:is([data-selected=true],:hover) { background: color-mix(in srgb, currentColor 12%, transparent); }
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-rating-form { gap: 18px; }
.ih-root[data-ih-layout=poster] .ih-rating-card .ih-button {
  border-radius: 3px;
  background: var(--ih-ink);
  color: white;
  min-height: 54px;
  font: 700 17px/21px 'Guest Roboto Condensed', sans-serif;
}
.ih-root[data-ih-layout=poster] .ih-privacy { text-align: center; }
.ih-root[data-ih-layout=poster] .ih-linktree {
  padding: 14px var(--ih-pad);
  background: var(--ih-paper);
  border-top: 1px dashed currentColor;
  color: var(--ih-field);
  position: relative;
}
.ih-root[data-ih-layout=poster] .ih-linktree::before,
.ih-root[data-ih-layout=poster] .ih-linktree::after {
  content: '';
  position: absolute;
  top: -10px;
  width: 20px;
  height: 20px;
  border-radius: 100%;
  background: var(--ih-field);
}
.ih-root[data-ih-layout=poster] .ih-linktree::before { left: -10px; }
.ih-root[data-ih-layout=poster] .ih-linktree::after { right: -10px; }
.ih-root[data-ih-layout=poster] .ih-linktree__grid { gap: 4px 0; }
.ih-root[data-ih-layout=poster] .ih-linktree__item:nth-child(even) { border-left: 1px solid color-mix(in srgb, var(--ih-field) 35%, transparent); }
.ih-root[data-ih-layout=poster] .ih-tile__arrow { display: none; }
.ih-root[data-ih-layout=poster] .ih-tile__label { font-family: 'Guest Manrope', var(--ih-body); font-weight: 700; }
.ih-root[data-ih-layout=poster] .ih-footer { margin-top: 0; padding: 0 0 10px; }
.ih-root[data-ih-layout=poster] .ih-footer__row, .ih-root[data-ih-layout=poster] .ih-footer__notice { padding-inline: 8px; }
.ih-root[data-ih-layout=poster] .ih-footer::before {
  content: '';
  display: block;
  height: 5px;
  margin-bottom: 20px;
  background: url('/guest/poster-customer-check-paper-and-print.svg') center bottom repeat-x;
}
@container guest (min-width: 840px) {
  .ih-root[data-ih-layout=poster] .ih-cover { height: 100%; --ih-shade: linear-gradient(color-mix(in srgb, var(--ih-field) 84%, transparent), rgb(0 0 0 / 46%) 32%); }
  .ih-root[data-ih-layout=poster] .ih-column {
    --ih-pad: 33px;
    max-width: 1440px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) min(49%, 466px);
    grid-auto-flow: row;
    /* Keep the title and header fixed across checks, ratings and optional notes. */
    align-content: start;
    padding: calc(60px + var(--ih-safe-top)) max(6.4cqw, var(--ih-gutter)) calc(60px + var(--ih-safe-bottom)) max(4.7cqw, var(--ih-gutter));
  }
  .ih-root[data-ih-layout=poster] .ih-column > * { grid-column: 2; min-width: 0; }
  .ih-root[data-ih-layout=poster] .ih-title, .ih-root[data-ih-layout=poster] [data-preview-part=welcome] { display: contents; }
  .ih-root[data-ih-layout=poster] .ih-title__kicker { grid-column: 2; }
  .ih-root[data-ih-layout=poster] .ih-column .ih-header + * .ih-title__name {
    grid-area: 1 / 1 / span 6;
    margin: 0;
    min-height: 0;
    align-self: start;
    padding: 0 22px 0 0;
    font-size: min(11.25cqw, 144px);
    line-height: 1.14;
  }
  .ih-root[data-ih-layout=poster] .ih-header {
    padding: 18px 26px 0;
    height: 62px;
    color: var(--ih-field);
    background: var(--ih-paper);
    border-radius: 3px 3px 0 0;
  }
  .ih-root[data-ih-layout=poster] .ih-header .ih-chip, .ih-root[data-ih-layout=poster] .ih-wordmark { color: var(--ih-field); background: none; text-shadow: none; }
  .ih-root[data-ih-layout=poster] .ih-logo {
    height: 40px;
    padding: 4px 8px;
    border-radius: 3px;
    background: var(--ih-field);
  }
  .ih-root[data-ih-layout=poster] .ih-rating-card .ih-card-title { font-size: 37px; line-height: 44px; margin-bottom: 28px; }
  .ih-root[data-ih-layout=poster] .ih-response[data-ih-response=arrival] { padding-bottom: 33px; }
  .ih-root[data-ih-layout=poster] .ih-privacy { margin-top: 28px; }
  .ih-root[data-ih-layout=poster] .ih-footer {
    background: var(--ih-paper);
    color: var(--ih-field);
    padding: 0 var(--ih-pad);
  }
  .ih-root[data-ih-layout=poster] .ih-footer::before { height: 1px; background: currentColor; opacity: .3; margin-bottom: 28px; }
  .ih-root[data-ih-layout=poster] .ih-column .ih-header { z-index: auto; }
  /* Only the check lacks a footer. Otherwise the empty header backs the privacy link. */
  .ih-root[data-ih-layout=poster] .ih-column:not(:has(.ih-footer)) .ih-header:empty { background: none; }
  .ih-root[data-ih-layout=poster] .ih-column > .ih-notice { align-self: start; }
  .ih-root[data-ih-layout=poster] .ih-title .ih-title__kicker { border-radius: 0; }
  .ih-root[data-ih-layout=poster] .ih-header .ih-chip:focus-visible { outline-color: var(--ih-field); }
  .ih-root[data-ih-layout=poster] .ih-column:not(:has(.ih-wordmark,.ih-logo)) .ih-footer__link {
    position: absolute;
    grid-area: 1 / 2;
    left: var(--ih-pad);
    top: 18px;
    max-width: calc(100% - 150px);
  }
  .ih-root[data-ih-layout=poster] .ih-column:not(:has(.ih-wordmark,.ih-logo)) .ih-footer__made { margin-inline: auto; }
  .ih-root[data-ih-layout=poster] .ih-footer::after {
    content: '';
    display: block;
    transform: translateY(5px);
    margin: 10px calc(-1 * var(--ih-pad)) 0;
    height: 5px;
    background: url('/guest/poster-customer-check-paper-and-print.svg') center bottom repeat-x;
  }
}


/* Studio. Keep the form's native controls together in the DOM while the
   privacy line and Send share the row immediately beneath the scale. */
.ih-root[data-ih-layout=studio] {
  --ih-inset: clamp(16px, calc(12cqw - 23px), 24px);
  --ih-star: url('/guest/studio-icon-star.svg');
  --ih-star-size: 32px;
  --ih-star-ink: white;
  --ih-display: 'Guest Lora', Georgia, serif;
  --ih-paper: #f8f5f0;
  --ih-muted: #645e54;
  --ih-edge: #d7d0c6;
}
.ih-root[data-ih-layout=studio] .ih-cover {
  height: calc(var(--ih-safe-top) + 455px);
  --ih-shade: linear-gradient(90deg, color-mix(in srgb, var(--ih-field) 92%, transparent), rgb(0 0 0 / 56%) 95%),
              linear-gradient(transparent 40%, var(--ih-field) 98%);
}
.ih-root[data-ih-layout=studio] .ih-title { gap: 6px; min-height: 180px; }
.ih-root[data-ih-layout=studio] .ih-title__name {
  font: italic 400 clamp(56px, 19.5cqw, 76px)/1.16 'Guest Instrument Serif', var(--ih-display);
  letter-spacing: -.026em;
}
.ih-root[data-ih-layout=studio] .ih-header { height: 78px; }
.ih-root[data-ih-layout=studio] .ih-header:not(:has(.ih-wordmark,.ih-logo)) + * .ih-title__name {
  margin-top: -59px;
  padding-right: 92px;
}
.ih-root[data-ih-layout=studio] .ih-title .ih-title__kicker { color: white; letter-spacing: .18em; font-weight: 500; }
.ih-root[data-ih-layout=studio] .ih-response { margin-top: 0; }
.ih-root[data-ih-layout=studio] .ih-rating-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) min(39%, 132px);
  gap: 0 14px;
}
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-rating-form { display: contents; }
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-card-title {
  max-width: 292px;
  margin-bottom: 12px;
  text-align: left;
  font: 400 33px/39px var(--ih-display);
  letter-spacing: -.033em;
}
.ih-root[data-ih-layout=studio] .ih-rating-card :is(.ih-card-title, .ih-fieldset, .ih-banner) { grid-column: 1 / -1; }
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-fieldset { position: relative; margin-bottom: 38px; }
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-scale { padding-top: 6px; }
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-banner {
  margin-bottom: 14px;
  color: var(--ih-field);
  background: transparent;
  border-color: currentColor;
}
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-button {
  hyphens: manual;
  overflow-wrap: anywhere;
  grid-column: 2;
  justify-content: space-between;
  align-self: center;
  font-size: 16px;
  font-weight: 500;
  background: var(--ih-ink);
  color: white;
  padding-inline: 16px;
  order: 2;
}
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-button:focus-visible { outline-color: var(--ih-ink); }
.ih-root[data-ih-layout=studio] .ih-privacy {
  background: var(--ih-paper);
  grid-column: 1;
  align-self: center;
  color: var(--ih-muted);
  margin: 0;
  order: 1;
}
.ih-root[data-ih-layout=studio] .ih-linktree, .ih-root[data-ih-layout=studio] .ih-footer { position: relative; background: var(--ih-paper); }
.ih-root[data-ih-layout=studio] .ih-linktree { margin-top: 27px; color: #312e2a; }
.ih-root[data-ih-layout=studio] .ih-linktree__grid { grid-template-columns: minmax(0, 1fr); gap: 0; }
/* When just the leading link has a picture it spans the two rows. The
   picture remains inside that first link, with the original tap counter. */
.ih-root[data-ih-layout=studio] .ih-linktree__grid:has(> :first-child .ih-tile--photo):has(> :nth-child(2):last-child .ih-tile--icon) {
  position: relative;
  padding-left: 95px;
}
.ih-root[data-ih-layout=studio] .ih-linktree__grid:has(> :nth-child(2):last-child .ih-tile--icon) .ih-tile--photo {
  position: static;
  overflow: visible;
  transform: none;
}
.ih-root[data-ih-layout=studio] .ih-linktree__grid:has(> :nth-child(2):last-child .ih-tile--icon) .ih-tile__image {
  position: absolute;
  width: 80px;
  height: 100%;
}
.ih-root[data-ih-layout=studio] .ih-tile--photo .ih-tile__arrow {
  background: none;
  color: currentColor;
  padding: 0;
  width: 17px;
  height: 17px;
}
.ih-root[data-ih-layout=studio] .ih-linktree__item { border-top: 1px solid var(--ih-edge); }
.ih-root[data-ih-layout=studio] .ih-linktree__item:last-child { border-bottom: 1px solid var(--ih-edge); }
.ih-root[data-ih-layout=studio] .ih-linktree .ih-tile { justify-content: space-between; padding-inline: 0; }
.ih-root[data-ih-layout=studio] .ih-linktree .ih-tile__top { order: 1; position: static; }
.ih-root[data-ih-layout=studio] .ih-tile__icon { display: none; }
.ih-root[data-ih-layout=studio] .ih-tile__label { font-family: 'Guest Manrope', var(--ih-body); font-weight: 700; }
.ih-root[data-ih-layout=studio] .ih-footer { color: var(--ih-muted); margin-top: 42px; padding-inline: 0; }
.ih-root[data-ih-layout=studio] .ih-footer__ack { color: var(--ih-ink); }
/* Anchor the paper to the end of the question, not a fixed photo height.
   A translated question, error, or extra links can extend the whole page. */
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-fieldset::after,
.ih-root[data-ih-layout=studio] .ih-column:not(:has(.ih-rating-card)) :is(.ih-linktree,.ih-footer)::before {
  content: '';
  position: absolute;
  z-index: -1;
  left: calc(50% - 50cqw);
  width: 100cqw;
  height: 100%;
  background: var(--ih-paper);
  box-shadow: 0 100dvh 0 100dvh var(--ih-paper);
  top: -18px;
  pointer-events: none;
}
.ih-root[data-ih-layout=studio] .ih-rating-card .ih-fieldset::after { top: calc(100% + 20px); }
/* The accent is checked on a solid field. Change sits over the cover at every width. */
.ih-root[data-ih-layout=studio] .ih-receipt { --ih-accent-text: var(--ih-text); }
@container guest (min-width: 840px) {
  .ih-root[data-ih-layout=studio] .ih-cover {
    height: 100%;
    /* Keep the receipt and Start over notice shaded through the full left column. */
    --ih-shade: linear-gradient(90deg, var(--ih-field) 8%, color-mix(in srgb, var(--ih-field) 95%, transparent) 50%, transparent 65%);
  }
  .ih-root[data-ih-layout=studio] .ih-column {
    --ih-space: max(7.5cqw, var(--ih-gutter));
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-rows: auto auto minmax(396px, 1fr) auto;
    max-width: none;
    padding: calc(56px + var(--ih-safe-top)) var(--ih-space) calc(48px + var(--ih-safe-bottom));
  }
  .ih-root[data-ih-layout=studio] .ih-column > * { grid-column: 1; min-width: 0; }
  .ih-root[data-ih-layout=studio] .ih-header {
    grid-column: 1 / -1;
    height: 44px;
    padding: 0;
  }
  .ih-root[data-ih-layout=studio] .ih-column .ih-header + * .ih-title__name {
    margin-top: -52px;
    padding-right: 0;
    font-size: 104px;
    letter-spacing: -.027em;
  }
  .ih-root[data-ih-layout=studio] .ih-column:has(.ih-wordmark,.ih-logo) .ih-title .ih-title__name { margin-top: 0; }
  .ih-root[data-ih-layout=studio] .ih-title { min-height: 130px; }
  .ih-root[data-ih-layout=studio] .ih-response, .ih-root[data-ih-layout=studio] .ih-column > .ih-notice { max-width: 428px; }
  .ih-root[data-ih-layout=studio] .ih-column > .ih-notice { align-self: start; }
  .ih-root[data-ih-layout=studio] .ih-response { padding-bottom: 88px; }
  .ih-root[data-ih-layout=studio] .ih-rating-card { grid-template-columns: minmax(0,1fr) min(39%, 161px); gap: 0 24px; }
  .ih-root[data-ih-layout=studio] .ih-rating-card .ih-card-title { max-width: 386px; font-size: 43px; line-height: 53px; margin-bottom: 34px; }
  .ih-root[data-ih-layout=studio] .ih-rating-card .ih-fieldset { margin-bottom: 48px; }
  .ih-root[data-ih-layout=studio] .ih-rating-card .ih-fieldset::after,
  .ih-root[data-ih-layout=studio] .ih-column:not(:has(.ih-rating-card)) .ih-linktree::before { content: none; }
  .ih-root[data-ih-layout=studio] .ih-rating-card .ih-banner,
  .ih-root[data-ih-layout=studio] .ih-privacy { color: white; background: transparent; }
  .ih-root[data-ih-layout=studio] .ih-rating-card .ih-button { color: var(--ih-field); background: var(--ih-paper); min-height: 56px; padding-inline: 22px; }
  .ih-root[data-ih-layout=studio] .ih-rating-card .ih-button:focus-visible { outline-color: var(--ih-paper); }
  .ih-root[data-ih-layout=studio] .ih-linktree, .ih-root[data-ih-layout=studio] [data-preview-part=linktree] { grid-row: 4; margin-top: 0; padding-right: 6cqw; }
  .ih-root[data-ih-layout=studio] [data-preview-part=linktree] .ih-linktree { padding: 0; }
  .ih-root[data-ih-layout=studio] .ih-linktree .ih-tile { min-height: 58px; }
  .ih-root[data-ih-layout=studio] .ih-linktree__grid:has(> :first-child .ih-tile--photo):has(> :nth-child(2):last-child .ih-tile--icon) { padding-left: 150px; }
  .ih-root[data-ih-layout=studio] .ih-linktree__grid:has(> :nth-child(2):last-child .ih-tile--icon) .ih-tile__image { width: 120px; }
  .ih-root[data-ih-layout=studio] .ih-footer {
    grid-area: 4 / 2;
    border-left: 1px solid var(--ih-edge);
    padding: 8px 0 0 5.5cqw;
    margin-top: 0;
  }
  .ih-root[data-ih-layout=studio] .ih-column .ih-footer::before,
  .ih-root[data-ih-layout=studio] .ih-column:not(:has(.ih-rating-card)) .ih-footer::before {
    content: '';
    position: absolute;
    z-index: -1;
    background: var(--ih-paper);
    inset: -52px calc(-1 * var(--ih-space)) -100dvh calc(-50cqw - 1px);
    box-shadow: none;
    width: auto;
    height: auto;
    pointer-events: none;
  }
}


/* Long names keep all of their letters, with a smaller first line before
   wrapping. The narrow Studio button also leaves room for longer translations. */
.ih-root[data-ih-layout=heritage] .ih-title[data-ih-long-name] .ih-title__name { font-size: clamp(30px, 9.5cqw, 52px); }
.ih-root[data-ih-layout=poster] .ih-column .ih-title[data-ih-long-name] .ih-title__name { font-size: clamp(32px, 9.5cqw, 72px); }
.ih-root[data-ih-layout=studio] .ih-column .ih-title[data-ih-long-name] .ih-title__name { font-size: clamp(36px, 10.4cqw, 60px); }
@container guest (max-width: 359px) {
  .ih-root[data-ih-layout=studio] .ih-rating-card .ih-button { padding-inline: 9px; gap: 5px; }
}

@media (forced-colors: active) {
  .ih-root[data-ih-layout] .ih-star .ih-star__glyph[data-filled=false] { display: block; }
  .ih-root[data-ih-layout] .ih-star:has([data-filled=false])::before { content: none; }
}
`
