/**
 * The flomo look, as a single injectable stylesheet.
 *
 * It is exported as a string rather than a `.css` file on purpose: the web app
 * is bundled by Vite and the DSH panel by esbuild, and a plain string injects
 * identically in both with no loader configuration. The cost is losing editor
 * syntax highlighting here; the benefit is that there is exactly one styling
 * path to debug.
 *
 * Every colour is a custom property on `.fl-root`, and every rule uses only
 * those — which is what makes the dark palette below a single block: it gives
 * each token its dark value and nothing in the sheet has to be written twice.
 * The DSH panel may override the tokens to follow the host theme, and the web
 * app simply takes the defaults.
 *
 * @module @flomo/ui/styles
 */

import { EDITOR_CSS } from './editor-style.ts'
import { TOOLBAR_CSS } from './toolbar-style.ts'
import { MEDIA_CSS } from './media-style.ts'
import { WRITING_TOOLS_CSS } from './writing-tools-style.ts'
import { LINK_TOOLS_CSS } from './link-tools-style.ts'
import { NOTE_TABS_CSS } from './note-tabs-style.ts'

/** `id` of the injected `<style>` element, so injection stays idempotent. */
export const STYLE_ELEMENT_ID = 'flomo-sim-styles'

/** The complete stylesheet. */
export const FLOMO_CSS = `
/* The tokens, and nothing else, so that a surface can opt back into the light
   set from inside a dark page — the export preview does, because a shared
   image or a printed PDF is expected on white. */
.fl-root, .fl-force-light {
  --flomo-bg: #ffffff;
  --flomo-bg-sunken: #fafafa;
  --flomo-text: #2b2b2b;
  /* Secondary text is 12–13px in places, so it has to clear 4.5:1 on every
     background it sits on — cards are white but the sidebar is on #fafafa and
     rows hover at #f7f7f7. #666 clears all three (5.4:1 at worst); #707070
     clears them at 4.6:1. The old #8a8a8a / #b8b8b8 pair was 3.5:1 and 2:1,
     which is why timestamps vanished outdoors. */
  --flomo-text-soft: #666666;
  --flomo-text-faint: #707070;
  --flomo-border: #efefef;
  --flomo-border-strong: #e3e3e3;
  --flomo-green: #18a058;
  --flomo-green-soft: #eaf6f0;
  --flomo-hover: #f7f7f7;
  --flomo-danger: #d03050;
  --flomo-blue: #4a7df0;
  --flomo-blue-strong: #2f62d8;
  --flomo-blue-soft: #ecf2fe;
  --flomo-input-bg: #f2f2f2;

  /* Fills that carry light text — the active nav row, the send button, a
     checked box — and the light text itself. Kept apart from --flomo-green,
     the brand green that colours links and icons, because white on #18a058 is
     only 3.4:1; #128349 is the nearest shade that clears 4.5:1, and the two
     read as the same green side by side. */
  --flomo-accent: #128349;
  --flomo-accent-hover: #0f743b;
  --flomo-on-accent: #ffffff;
  --flomo-danger-soft: #fdf0f3;
  --flomo-danger-fill: #d03050;
  --flomo-danger-fill-hover: #b4405c;

  /* The soft tints: a pale background with a dark tone of the same hue. */
  --flomo-highlight: #fff3a3;
  --flomo-highlight-text: #8a6d00;
  --flomo-ref-hover: #ffe566;
  --flomo-mark-blue: #dfe9fd;
  --flomo-warn-soft: #fdf1dd;
  --flomo-warn-text: #b06a00;
  --flomo-warn-box: #fff8e8;
  --flomo-warn-strong: #8a5a00;
  --flomo-warm-soft: #fff3df;
  --flomo-warm-text: #945818;
  --flomo-good-text: #107445;
  --flomo-info-text: #305fba;
  --flomo-heat-1: #c6e7d5;
  --flomo-heat-2: #8ed3ae;
  --flomo-heat-3: #47b881;
  --flomo-chip-dark: #2b2b2b;

  /* What the page shows through a dialog, and what a floating surface casts. */
  --flomo-scrim: rgba(19, 36, 31, 0.33);
  --flomo-scrim-strong: rgba(0, 0, 0, 0.32);
  --flomo-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);

  /* Reading text. The three --flomo-* the appearance puts on the document
     are inherited; everything else is derived from them here. */
  --flomo-size: var(--flomo-font-size, 15px);
  --flomo-line: calc(var(--flomo-size) * var(--flomo-leading, 1.78));

  --flomo-radius: 10px;
  --flomo-radius-sm: 6px;
  --flomo-font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
  --flomo-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  color-scheme: light;
}

.fl-root {

  /* flomo centres the whole two-column block as one unit: sidebar and feed sit
     shoulder to shoulder over the grey page, and the page scrolls together.
     The host is display:flex (to make the app fill the page height), which makes
     this element a flex item — and a flex item with no width shrinks to its
     content, hence the explicit width. */
  display: flex;
  justify-content: center;
  gap: 36px;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding: 0 28px;
  font-family: var(--flomo-font);
  font-size: 15px;
  color: var(--flomo-text);
  background: var(--flomo-bg-sunken);
  -webkit-font-smoothing: antialiased;
}

/* Dark. The attribute is put on the document by the appearance module, which
   resolves "follow the system" itself, so the palette exists exactly once.
   Text on card 12.6:1; secondary 6.7:1 and tertiary 4.6:1 at their worst, on
   the hover row; white on the accent fill 4.9:1; the green 5.4:1 on its tint. */
:root[data-flomo-theme="dark"] .fl-root:not(.fl-force-light) {
  color-scheme: dark;
  --flomo-bg: #202326;
  --flomo-bg-sunken: #151719;
  --flomo-text: #e3e6e5;
  --flomo-text-soft: #a3abaa;
  --flomo-text-faint: #929b9a;
  --flomo-border: #30363a;
  --flomo-border-strong: #3d4449;
  --flomo-green: #3cc07a;
  --flomo-green-soft: rgba(47, 181, 111, 0.14);
  --flomo-hover: #272b2f;
  --flomo-danger: #e9637c;
  --flomo-blue: #7aa2ff;
  --flomo-blue-strong: #9ab6ff;
  --flomo-blue-soft: rgba(122, 162, 255, 0.14);
  --flomo-input-bg: #2a2f33;
  --flomo-accent: #1b8050;
  --flomo-accent-hover: #1f8f5a;
  --flomo-on-accent: #ffffff;
  --flomo-danger-soft: rgba(233, 99, 124, 0.14);
  --flomo-danger-fill: #c43c58;
  --flomo-danger-fill-hover: #d2455f;
  /* Tints invert: a dark wash of the hue with a bright tone of it on top. */
  --flomo-highlight: #6a5c14;
  --flomo-highlight-text: #f1dc82;
  --flomo-ref-hover: #7a6914;
  --flomo-mark-blue: #2b3d63;
  --flomo-warn-soft: rgba(240, 170, 90, 0.14);
  --flomo-warn-text: #f0b35c;
  --flomo-warn-box: rgba(240, 170, 90, 0.1);
  --flomo-warn-strong: #f5c56a;
  --flomo-warm-soft: rgba(240, 170, 90, 0.16);
  --flomo-warm-text: #f0b066;
  --flomo-good-text: #6fd59f;
  --flomo-info-text: #9db9ff;
  --flomo-heat-1: #1d5a3b;
  --flomo-heat-2: #2a8f5c;
  --flomo-heat-3: #3fc281;
  --flomo-chip-dark: #383d42;
  --flomo-scrim: rgba(0, 0, 0, 0.6);
  --flomo-scrim-strong: rgba(0, 0, 0, 0.65);
  --flomo-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
}

.fl-root *,
.fl-root *::before,
.fl-root *::after { box-sizing: border-box; }

@media (prefers-reduced-motion: reduce) {
  /* The one place that asked before was the caret. This covers the rest —
     hovers, menus, the spinner — without having to find them one by one. */
  .fl-root *, .fl-root *::before, .fl-root *::after {
    transition-duration: 0.01ms;
    animation-duration: 0.01ms;
    animation-iteration-count: 1;
  }
}

/* ── sidebar ─────────────────────────────────────────────────────────── */

.fl-sidebar {
  /* Sized to hold flomo's calendar: 289px of grid (fourteen weeks of 16px
     squares at a 21px pitch) plus breathing room. No divider and no independent
     scroll: the sidebar is simply the left half of the centred block, and the
     page scrolls as one. */
  width: 330px;
  flex: none;
  align-self: flex-start;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 20px 0 24px;
}

.fl-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px 18px;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.2px;
}

.fl-brand-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--flomo-green);
  flex: none;
}

.fl-nav-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--flomo-radius-sm);
  background: transparent;
  color: var(--flomo-text);
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}

.fl-nav-label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.fl-nav-icon {
  width: 18px;
  flex: none;
  text-align: center;
  font-size: 13px;
  line-height: 1;
}

.fl-nav-item:hover { background: var(--flomo-hover); }

.fl-nav-item[aria-current="true"] {
  background: var(--flomo-accent);
  color: var(--flomo-on-accent);
  font-weight: 600;
}

.fl-nav-item[aria-current="true"]:hover { background: var(--flomo-accent); }

.fl-nav-item[aria-current="true"] .fl-nav-count { color: color-mix(in srgb, var(--flomo-on-accent) 80%, transparent); }

.fl-nav-count {
  font-size: 12px;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

.fl-sidebar-section {
  margin: 18px 10px 6px;
  font-size: 11px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: var(--flomo-text-faint);
}

.fl-tag-list { display: flex; flex-direction: column; gap: 1px; }

/* A branch is its row plus, when unfolded, the nested branches below it. */
.fl-tag-branch { display: flex; flex-direction: column; gap: 1px; }

.fl-tag-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--flomo-radius-sm);
  background: transparent;
  color: var(--flomo-text);
  font: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
}

.fl-tag-row:hover { background: var(--flomo-hover); }
.fl-tag-row[aria-current="true"] { color: var(--flomo-green); font-weight: 600; }

.fl-tag-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Keep the count and the pin packed on the right when a row carries all three. */
.fl-tag-row .fl-nav-count { margin-left: auto; }

/* The fold arrow heads every tree row — a live toggle on branches, a same-width
   spacer on leaves, so names stay aligned down the list. */
.fl-tag-fold {
  flex: none;
  width: 13px;
  font-size: 10.5px;
  line-height: 1;
  text-align: center;
  color: var(--flomo-text-soft);
  cursor: pointer;
  user-select: none;
}

.fl-tag-fold:hover { color: var(--flomo-text); }

.fl-tag-fold-none { cursor: default; }

/* The pin floats in on hover and stays lit while pressed — the affordance
   flomo uses to lift a tag into its pinned section. */
.fl-tag-pin {
  flex: none;
  border: 0;
  background: transparent;
  padding: 0 2px;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.fl-tag-row:hover .fl-tag-pin,
.fl-tag-pin:focus-visible,
.fl-tag-pin[aria-pressed="true"] { opacity: 1; }

.fl-tag-pin:hover { transform: scale(1.15); }

.fl-tag-pin:focus-visible { outline: 1px solid var(--flomo-green); border-radius: 3px; }

.fl-sidebar-foot { margin-top: auto; padding-top: 16px; }

.fl-shortcut-hint {
  padding: 12px 10px 0;
  font-size: 11.5px;
  line-height: 1.9;
  color: var(--flomo-text-faint);
}

.fl-shortcut-hint kbd {
  font-family: var(--flomo-mono);
  font-size: 10.5px;
  padding: 1px 4px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 4px;
  background: var(--flomo-bg-sunken);
  color: var(--flomo-text-soft);
}

/* ── main column ─────────────────────────────────────────────────────── */

.fl-main {
  /* One width for every view. It used to be min(70vw, 860px) here and wider on
     the TODO page, which made the centred sidebar and feed jump sideways every
     time the two views were switched. The TODO width is now the house width:
     shrink-wraps to the column (at most 86% of the viewport / 1240px) so the
     gap between the columns stays a gap instead of becoming centring space, and
     to the column's height so the page — not the column — is what scrolls. */
  flex: 0 1 auto;
  align-self: flex-start;
  width: min(86vw, 1240px);
  min-width: 0;
  /* Clipped, not hidden: overflow hidden makes this a scroll container of its
     own, and a sticky element inside — the reading page's outline — then
     sticks to a box that never scrolls instead of to the page. Overflow clip
     cuts the same overflow and leaves the page as the only scroller. */
  overflow-x: clip;
}

.fl-column {
  padding: 24px 0 120px;
}

/* The reading column. A line of more than about forty-five characters is hard
   to find one's way back from, so notes are kept to a measure and centred in
   the space the sidebar leaves. Views that lay out their own width — a
   calendar, a chart grid, settings — mark the main element wide and are left
   alone. "宽" in the appearance sets the measure to none. */
.fl-main:not([data-wide]) > .fl-column {
  max-width: var(--flomo-measure, 690px);
  margin-inline: auto;
}

/* One note, laid out for reading: its chapters on the left, the text on the
   right, and what follows the note — links to it — under the text, in the
   text's column. The text keeps the measure chosen in the appearance, so a
   line here is as long as a line in the feed; the outline is had beside it
   rather than taken out of it. */
.fl-reading {
  /* The width that decides between the two layouts is this view's own, not the
     viewport's or an ancestor's. The query lays out the children: a container
     query is answered by an ancestor, never by the element itself. */
  container: reading / inline-size;
  /* The outline's column — the editor's width for it — and the gap after it.
     The note's grid and the block placed under its text are both measured with
     these, so the two line up. */
  --fl-toc-column: 154px;
  --fl-toc-gap: 16px;
}
/* The note. A block, with the outline for a strip above the text — which is
   also what keeps the strip with the note: it is the note's, not the page's. */
.fl-reading-note { display: block; }
.fl-reading-body,
.fl-reading-after {
  width: 100%;
  max-width: var(--flomo-measure, 690px);
  margin-inline: auto;
}

/* A table of contents: one line per heading, indented by level, the current
   one marked. The editor shows it in its own column (.fl-directory, which also
   sets that column's width); the reading page beside a note. */
.fl-toc button {
  flex: none;
  display: block;
  text-align: left;
  color: var(--flomo-text-soft);
  border: 0;
  background: none;
  font: 13px/2.25 var(--flomo-font);
  border-radius: 5px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 8px;
}
.fl-toc button[data-level="2"] { padding-left: 18px; }
.fl-toc button[data-level="3"] { padding-left: 28px; }
.fl-toc button[data-level="4"] { padding-left: 38px; }
.fl-toc button[data-level="5"] { padding-left: 48px; }
.fl-toc button[data-level="6"] { padding-left: 58px; }
.fl-toc button:hover,
.fl-toc button[aria-current="true"] { color: var(--flomo-green); background: var(--flomo-green-soft); }

/* Wide: the outline is a column on the left, as tall as the viewport less a
   margin, and stays put while the page scrolls under it. The text keeps the
   measure, centred in the width that is left; what follows it is placed the
   same way — the outline's column kept free before it, so it sits under the
   text and not under the outline. */
@container reading (min-width: 760px) {
  .fl-reading[data-outline] .fl-reading-note {
    display: grid;
    grid-template-columns: var(--fl-toc-column) minmax(0, 1fr);
    gap: 0 var(--fl-toc-gap);
  }
  .fl-reading[data-outline] .fl-reading-outline {
    display: flex;
    flex-direction: column;
    align-self: start;
    position: sticky;
    top: 16px;
    max-height: calc(100vh - 32px);
    overflow: auto;
    scrollbar-width: thin;
    padding-right: 9px;
    border-right: 1px solid var(--flomo-border);
  }
  .fl-reading[data-outline] .fl-reading-after {
    padding-left: calc(var(--fl-toc-column) + var(--fl-toc-gap));
    max-width: calc(var(--flomo-measure, 690px) + var(--fl-toc-column) + var(--fl-toc-gap));
  }
}

/* Narrow: the outline is a strip above the text instead, one row that scrolls
   sideways, and it stays at the top of the screen while the note is read. The
   same width decides both layouts, so no width loses the outline. */
@container reading (max-width: 759.98px) {
  .fl-reading[data-outline] .fl-reading-outline {
    display: flex;
    flex-direction: row;
    position: sticky;
    top: 0;
    z-index: 2;
    gap: 4px;
    margin: 0 -4px 12px;
    padding: 6px 4px;
    overflow-x: auto;
    scrollbar-width: none;
    background: var(--flomo-bg-sunken);
    border-bottom: 1px solid var(--flomo-border);
  }
  .fl-reading[data-outline] .fl-reading-outline::-webkit-scrollbar { display: none; }
  .fl-reading[data-outline] .fl-toc button,
  .fl-reading[data-outline] .fl-toc button[data-level] {
    width: auto;
    padding: 2px 10px;
    font-size: 12px;
    line-height: 1.9;
    border: 1px solid var(--flomo-border);
    border-radius: 999px;
  }
  .fl-reading[data-outline] .fl-toc button[aria-current="true"] { border-color: transparent; }
}

.fl-column-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.fl-column-title { font-size: 19px; font-weight: 600; margin: 0; }

.fl-title-wrap { position: relative; display: flex; align-items: center; min-width: 0; }
.fl-cloud-sync {
  display: inline-grid; place-items: center; flex: none; width: 32px; height: 32px;
  border: none; border-radius: 50%; color: var(--flomo-text-faint); background: transparent;
  cursor: pointer; vertical-align: middle;
}
.fl-cloud-sync:hover, .fl-cloud-sync:focus-visible { background: var(--flomo-hover); color: var(--flomo-text); }
.fl-cloud-sync[data-state=pending], .fl-cloud-sync[aria-busy=true] { color: var(--flomo-green); }
.fl-cloud-sync[data-state=warn] { color: var(--flomo-danger, #c06332); }
.fl-cloud-sync:disabled { cursor: progress; }

/* The title doubles as the view switcher: a caret marks it as a dropdown, in
   the way flomo's feed header opens one. */
.fl-title-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: -6px;
  padding: 2px 8px 2px 6px;
  border: 0;
  border-radius: var(--flomo-radius-sm);
  background: transparent;
  font: inherit;
  font-size: 19px;
  font-weight: 600;
  color: inherit;
  cursor: pointer;
}

.fl-title-toggle:hover { background: var(--flomo-hover); }

.fl-title-caret { font-size: 11px; color: var(--flomo-text-faint); }

.fl-title-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 160px;
  padding: 5px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08);
}

.fl-title-menu-item {
  padding: 7px 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--flomo-text);
  font: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

.fl-title-menu-item:hover { background: var(--flomo-hover); }
.fl-title-menu-item[data-current="true"] { color: var(--flomo-green); font-weight: 600; }

/* A grey pill, not a bordered box: flomo's search reads as part of the page
   until it is used, and the Ctrl K hint lives inside the pill at its end. The
   pill itself is white now — the page behind it is the grey. */
.fl-search {
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  padding: 6px 14px;
  min-width: 220px;
  background: var(--flomo-bg);
}

.fl-search:focus-within {
  border-color: var(--flomo-border-strong);
  background: var(--flomo-bg);
}

.fl-search input {
  border: 0;
  outline: 0;
  background: transparent;
  font: inherit;
  font-size: 13.5px;
  color: inherit;
  width: 100%;
  min-width: 0;
}

.fl-search input::placeholder { color: var(--flomo-text-faint); }

.fl-search-kbd { display: flex; gap: 3px; flex: none; }

.fl-search-kbd kbd {
  font-family: var(--flomo-mono);
  font-size: 10px;
  line-height: 1;
  padding: 3px 5px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 4px;
  background: var(--flomo-bg);
  color: var(--flomo-text-faint);
}

/* ── composer ────────────────────────────────────────────────────────── */

.fl-composer {
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius);
  padding: 12px 14px 8px;
  margin-bottom: 26px;
  background: var(--flomo-bg);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.fl-composer:focus-within {
  border-color: var(--flomo-green);
  box-shadow: 0 0 0 3px var(--flomo-green-soft);
}

.fl-composer textarea {
  display: block;
  width: 100%;
  /* flomo's box is a comfortable paragraph tall before you type; the component
     grows it further with content up to its own cap. */
  min-height: 150px;
  border: 0;
  outline: 0;
  resize: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--flomo-size);
  line-height: var(--flomo-leading, 1.78);
}

.fl-composer textarea::placeholder { color: var(--flomo-text-faint); }

/* The diary uses the capture box as its one and only editor. Its field is 70%
   of the viewport tall so a whole day has room; the inline auto-height the
   component writes stays in place but these two bounds win over it. */
.fl-composer.fl-composer-tall textarea {
  min-height: 70vh;
  max-height: 70vh;
}

.fl-composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 32px;
  margin-top: 6px;
}

.fl-composer-tools { display: flex; align-items: center; gap: 2px; }

.fl-tool-divider {
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--flomo-border-strong);
}

.fl-tool-text { font-size: 13px; font-weight: 600; letter-spacing: 0.2px; }

/* The Aa format menu: a small floating card above the button, one glyph per
   format, exactly flomo's arrangement. */
.fl-aa-wrap { position: relative; display: flex; }

.fl-aa-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 20;
  display: flex;
  gap: 2px;
  padding: 4px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 8px;
  background: var(--flomo-bg);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.1);
}

.fl-aa-option {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--flomo-text);
  font: inherit;
  font-size: 13.5px;
  cursor: pointer;
}

.fl-aa-option:hover { background: var(--flomo-hover); }

.fl-aa-u { text-decoration: underline; text-underline-offset: 2px; }

.fl-aa-hl { padding: 0 3px; border-radius: 3px; background: var(--flomo-highlight); }

.fl-tool {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.fl-tool:hover { background: var(--flomo-hover); color: var(--flomo-text); }

.fl-tool:disabled { opacity: 0.4; cursor: default; }
.fl-tool:disabled:hover { background: transparent; color: var(--flomo-text-soft); }

.fl-composer-side { display: flex; align-items: center; gap: 10px; }

.fl-composer-count {
  font-size: 12px;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

.fl-attach-error { font-size: 12px; color: var(--flomo-danger); }

/* Attached images on a memo: square tiles under the body, like flomo's. */
.fl-memo-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.fl-memo-image {
  width: 104px;
  height: 104px;
  border-radius: 8px;
  object-fit: cover;
  border: 1px solid var(--flomo-border);
  display: block;
}

.fl-memo-image-loading,
.fl-memo-image-failed {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--flomo-bg-sunken);
  font-size: 11px;
  color: var(--flomo-text-faint);
}

/* The round send button flomo parks in the composer's bottom-right corner:
   green while there is something to send, quiet grey while there is not. */
.fl-send {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex: none;
  border: 0;
  border-radius: 50%;
  background: var(--flomo-accent);
  color: var(--flomo-on-accent);
  cursor: pointer;
}

.fl-send:hover { background: var(--flomo-accent-hover); }

.fl-send:disabled { background: var(--flomo-input-bg); color: var(--flomo-text-faint); cursor: default; }
.fl-send:disabled:hover { background: var(--flomo-input-bg); }

.fl-suggest {
  list-style: none;
  margin: 8px 0 0;
  padding: 4px;
  max-height: 216px;
  overflow-y: auto;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg);
}

.fl-suggest-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 6px 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--flomo-text);
  font: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

.fl-suggest-memo { justify-content: space-between; }

.fl-suggest-memo-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 260px;
}

.fl-suggest-item[data-active="true"] {
  background: var(--flomo-green-soft);
  color: var(--flomo-green);
}
.fl-slash {
  position: absolute; z-index: 6; inset-inline-start: 0; width: min(292px, 100%); margin: 0;
  max-height: min(300px, 40vh); overscroll-behavior: contain; scrollbar-width: thin;
  border-radius: 10px; box-shadow: 0 5px 20px #0e332316;
}
.fl-slash .fl-suggest-item { height: 40px; gap: 10px; justify-content: flex-start; }
.fl-slash .fl-nav-count { margin-left: auto; font: 12px var(--flomo-mono); }
.fl-slash-glyph {
  width: 26px; height: 26px; display: grid; place-items: center; font-size: 13px; font-weight: 600;
  border: 1px solid var(--flomo-border); background: var(--flomo-bg); border-radius: 6px;
}

.fl-button {
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg);
  color: var(--flomo-text);
  font: inherit;
  font-size: 13px;
  padding: 6px 14px;
  cursor: pointer;
}

.fl-button:hover { background: var(--flomo-hover); }
.fl-button:disabled { opacity: 0.45; cursor: default; }
.fl-button:disabled:hover { background: var(--flomo-bg); }

.fl-button-primary {
  background: var(--flomo-accent);
  border-color: var(--flomo-accent);
  color: var(--flomo-on-accent);
}

.fl-button-primary:hover { background: var(--flomo-accent-hover); }
.fl-button-primary:disabled:hover { background: var(--flomo-accent); }

.fl-button-ghost { border-color: transparent; color: var(--flomo-text-soft); }
.fl-button-ghost:hover { background: var(--flomo-hover); color: var(--flomo-text); }
.fl-button-danger { color: var(--flomo-danger); border-color: transparent; }
.fl-button-danger:hover { background: var(--flomo-danger-soft); }

/* ── feed ────────────────────────────────────────────────────────────── */

.fl-memo {
  position: relative;
  padding: 16px 18px;
  margin-bottom: 12px;
  /* A visible outline: on the grey page the white cards read as one column
     unless each is edged. */
  border: 1px solid var(--flomo-border-strong);
  border-radius: 12px;
  background: var(--flomo-bg);
}

.fl-memo-body {
  font-size: var(--flomo-size);
  line-height: var(--flomo-leading, 1.78);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.fl-memo-body code {
  font-family: var(--flomo-mono);
  font-size: 0.9em;
  background: var(--flomo-bg-sunken);
  padding: 1px 5px;
  border-radius: 4px;
}

.fl-memo-body .fl-para { margin: 0; }
.fl-memo-body .fl-para + .fl-para { margin-top: 0.75em; }

/* ── markdown ────────────────────────────────────────────────────────── */

.fl-md-h { font-weight: 600; line-height: 1.4; margin: 0.8em 0 0.3em; }
.fl-md-h:first-child { margin-top: 0; }

.fl-md-h[data-level="1"] { font-size: 21px; }
.fl-md-h[data-level="2"] { font-size: 19px; }
.fl-md-h[data-level="3"] { font-size: 17px; }
.fl-md-h[data-level="4"],
.fl-md-h[data-level="5"],
.fl-md-h[data-level="6"] { font-size: 15.5px; color: var(--flomo-text-soft); }

.fl-md-list { margin: 0.4em 0; padding-left: 1.6em; }
.fl-md-list li { margin: 0.15em 0; }
.fl-md-list li::marker { color: var(--flomo-text-faint); }
ul.fl-md-list > li:has(> .fl-task) { list-style: none; margin-left: -1.4em; }
.fl-md-list .fl-task { align-items: flex-start; max-width: 100%; }
.fl-md-list .fl-task-text { min-width: 0; }
.fl-md-list button.fl-task-box {
  display: flex; align-items: center; justify-content: center; flex: none; width: 19px; height: 27px;
  font-size: 0; line-height: 1; position: relative;
}
.fl-md-list button.fl-task-box::before {
  content: ''; width: 14px; height: 14px; border: 1.5px solid var(--flomo-text-faint); border-radius: 4px;
}
.fl-md-list button.fl-task-box[aria-checked=true]::before { background: var(--flomo-accent); border-color: var(--flomo-accent); }
.fl-md-list button.fl-task-box[aria-checked=true]::after {
  content: ''; position: absolute; top: 8px; left: 7px; width: 4px; height: 8px; border: solid white; border-width: 0 2px 2px 0;
  transform: translateY(-1px) rotate(45deg);
}

/* Nested outlines sit tight under their parent item, one indent step each. */
.fl-md-list .fl-md-list { margin: 0.1em 0; }

.fl-task { display: inline-flex; align-items: baseline; gap: 7px; }
.fl-task-box { color: var(--flomo-green); font-size: 0.95em; }
.fl-task-text { overflow-wrap: anywhere; }
.fl-task-done { color: var(--flomo-text-faint); text-decoration: line-through; }

/* A rendered task box with a line to rewrite is a button, not a glyph: it
   keeps the glyph's look but takes clicks and a keyboard focus ring. */
button.fl-task-box {
  appearance: none;
  background: none;
  border: 0;
  padding: 0 1px;
  margin: 0;
  font: inherit;
  line-height: inherit;
  color: var(--flomo-green);
  font-size: 0.95em;
  cursor: pointer;
  border-radius: 3px;
}
button.fl-task-box:hover { background: var(--flomo-green-soft); }
button.fl-task-box:focus-visible { outline: 1px solid var(--flomo-green); }

/* Inline image placeholders while a media ref decrypts, and when it will not
   come: same footprint as the image they stand in for. */
.fl-media-loading,
.fl-media-failed {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 64px;
  padding: 10px 14px;
  background: var(--flomo-bg-sunken);
  font-size: 11px;
  line-height: 1.6;
  text-align: center;
  overflow-wrap: anywhere;
  color: var(--flomo-text-faint);
}

.fl-md-hr {
  border: 0;
  border-top: 1px solid var(--flomo-border-strong);
  margin: 1em 0;
}

.fl-md-a { color: var(--flomo-blue); text-decoration: none; overflow-wrap: anywhere; }
.fl-md-a:hover { text-decoration: underline; }
button.fl-md-a { border: 0; padding: 0; background: none; font: inherit; text-align: inherit; cursor: pointer; }
.fl-md-h:focus-visible { outline: 2px solid var(--flomo-blue); outline-offset: 2px; }

.fl-md-img {
  display: block;
  max-width: 100%;
  max-height: 420px;
  border-radius: 8px;
  margin: 0.4em 0;
}
.fl-gallery {
  display: grid; align-items: start; justify-items: center; margin: .65em 0; min-width: 0;
}
.fl-gallery .fl-image-size, .fl-gallery .fl-md-img { min-width: 0; margin: 0; }
.fl-gallery > .fl-md-img, .fl-gallery > .fl-image-size[data-sized=false] {
  width: 100%; height: auto; object-fit: contain;
}
.fl-gallery .fl-image-size > .fl-md-img { width: 100%; height: auto; object-fit: contain; }
.fl-gallery-dialog .fl-gallery { max-height: 33dvh; overflow-y: auto; margin: 12px 0; }
.fl-root .fl-gallery-dialog .fl-gallery img.fl-md-img { max-height: 20dvh; }
.fl-gallery-dialog .fl-gallery-options {
  display: grid; grid-template-columns: 42px repeat(3, 1fr); gap: 6px; align-items: center; margin: 8px 0;
}
.fl-root .fl-image-dialog.fl-gallery-dialog button:not([aria-pressed=true]) {
  background: var(--flomo-bg-sunken); color: var(--flomo-text);
}
.fl-root .fl-gallery-dialog button[aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--flomo-green); }
.fl-root .fl-image-dialog.fl-gallery-dialog footer { margin: 14px 0 0; }
.fl-root .fl-image-dialog.fl-gallery-dialog footer button:last-child {
  background: var(--flomo-accent); color: var(--flomo-on-accent); margin-left: auto; padding-inline: 14px;
}
.fl-gallery-dialog small { color: var(--flomo-text-soft); }
.fl-image-size {
  position: relative; display: block; width: fit-content; max-width: 100%; margin: 0.4em 0; line-height: 1;
}
.fl-image-size > .fl-md-img { margin: 0; }
.fl-root .fl-image-size[data-sized=true] > img.fl-md-img { width: 100%; height: auto; max-height: none; }
.fl-root .fl-image-size:is(:hover,:focus-within,[data-dragging=true]):has(.fl-size-handle) > img {
  outline: 1px solid var(--flomo-green); outline-offset: -1px;
}
.fl-root .fl-image-size > button, .fl-root .fl-image-size .fl-size-badge {
  position: absolute; display: grid; place-items: center; color: white; border-radius: 6px;
  margin: 0; padding: 0; background: color-mix(in srgb, var(--flomo-accent) 85%, transparent); border: 0; opacity: 0; transition: opacity .12s;
  box-shadow: 0 1px 5px #0002;
}
.fl-root .fl-image-size .fl-size-handle {
  inset: 50% 0 auto auto; transform: translateY(-50%); width: 26px; height: min(46px, 100%);
  min-height: 24px; cursor: ew-resize; touch-action: none; user-select: none; background: transparent; box-shadow: none;
}
.fl-root .fl-image-size .fl-size-handle::before {
  content: ''; display: block; border: 1px solid #fffe; width: 7px; height: 27px; border-radius: 5px;
  background: var(--flomo-green); box-shadow: 0 1px 5px #0003;
}
.fl-root .fl-image-size .fl-size-reset { inset: 5px auto auto 5px; width: 25px; height: 25px; cursor: pointer; }
.fl-root .fl-image-size .fl-size-badge {
  inset: auto auto 5px 5px; font: 12px/20px var(--flomo-font); padding: 1px 6px; white-space: nowrap; pointer-events: none;
}
.fl-root .fl-image-size:is(:hover,:focus-within,[data-dragging=true]) > :is(button,.fl-size-badge) { opacity: 1; }
@media (hover: none), (pointer: coarse) { .fl-root .fl-image-size > button { opacity: .94; } }
.fl-root .fl-image-size > .fl-image-options { inset: 5px 5px auto auto; cursor: pointer; width: 30px; height: 24px; }
.fl-image-options::before { content: '•••'; font-size: 12px; letter-spacing: 1px; }
.fl-root :is(.fl-image-dialog,.fl-history) {
  position: fixed; inset: 0; margin: auto; padding: 18px; max-height: 80dvh; overflow: auto;
  width: min(420px, 94vw); background: var(--flomo-bg); color: var(--flomo-text);
  border-radius: 13px; border: 1px solid var(--flomo-border); font: 14px/1.6 var(--flomo-font);
  box-shadow: 0 8px 38px #0002; white-space: normal; text-align: left;
}
.fl-root .fl-history { width: min(760px, 94vw); }
.fl-trash section { padding: 10px 0; border-top: 1px solid var(--flomo-border); overflow-wrap: anywhere; }
.fl-trash summary { cursor: pointer; font-weight: 600; }
.fl-trash pre { white-space: pre-wrap; font: inherit; max-height: 28vh; overflow: auto; }
.fl-trash small { color: var(--flomo-text-soft); }
.fl-root .fl-trash .fl-trash-remove { color: var(--flomo-danger); background: transparent; }
.fl-trash input { width: 100%; margin-bottom: 10px; }
.fl-col-width { position: absolute; top: 0; right: -4px; bottom: 0; width: 9px; cursor: col-resize; touch-action: none; z-index: 2; }
.fl-col-width:hover { background: var(--flomo-green-soft); }
.fl-root .fl-block-menu { flex-wrap: wrap; max-width: calc(100% - 26px); }
.fl-root .fl-block-menu button:disabled { opacity: .45; cursor: default; }
.fl-md-live[data-center=true] { padding-block: var(--typewriter-pad, 0); }
/* Focus mode. Rows inside the block being edited carry data-in-focus from the
   editor; every other row steps back. Dimmed, not hidden: the shape of the
   text is what tells the writer how much is left. */
.fl-md-live[data-focus="true"] .fl-md-row:not([data-in-focus="true"]) { opacity: 0.26; transition: opacity .18s; }.fl-journal, .fl-archive, .fl-walk {
  background: var(--flomo-bg); border: 1px solid var(--flomo-border); border-radius: 12px;
  padding: 18px 22px; margin-bottom: 16px; font-size: 14px; line-height: 1.65; overflow-wrap: anywhere;
}
.fl-walk { padding: 12px; }
.fl-walk select { max-width: min(100%, 235px); }
.fl-journal > nav { border-bottom: 1px solid var(--flomo-border); padding: 0 0 13px; }
.fl-journal > nav button { padding: 6px 11px; }
.fl-journal > nav [aria-pressed=true] { font-weight: 600; }
.fl-journal small, .fl-journal p, .fl-walk small, .fl-archive p { color: var(--flomo-text-soft); font-size: 13px; font-weight: 400; }
.fl-journal .fl-journal-filter { padding: 14px 0; gap: 7px; }
.fl-journal .fl-day-actions > * { max-width: 100%; overflow-wrap: anywhere; }
.fl-journal h3 { margin: 20px 0 8px; font-size: 15px; }
.fl-journal h3 small { margin-left: 6px; }
.fl-journal .fl-day-hit { padding: 7px 0; }
.fl-journal .fl-day-hit button:hover, .fl-journal-entry:hover { background: var(--flomo-hover); }
.fl-journal mark { background: var(--flomo-green-soft); color: var(--flomo-green); font-weight: 600; }
.fl-journal-entry {
  display: grid; grid-template-columns: 72px 1fr; align-items: stretch; width: 100%; text-align: left;
  padding: 0; font: inherit; border: none; background: transparent; color: inherit; cursor: pointer; border-radius: 8px;
}
.fl-journal-entry time { padding: 13px 8px; color: var(--flomo-text-soft); font-size: 12px; line-height: 1.5; text-align: center; }
.fl-journal-entry b { display: block; color: var(--flomo-text); font-size: 18px; font-variant-numeric: tabular-nums; }
.fl-journal-entry > span { min-width: 0; position: relative; padding: 15px 10px 15px 24px; border-left: 1px solid var(--flomo-border-strong); }
.fl-journal-entry > span::before {
  position: absolute; content: ""; left: -6px; top: 21px; width: 11px; height: 11px; border-radius: 50%;
  background: var(--flomo-green); border: 2px solid var(--flomo-bg); box-shadow: 0 0 0 2px var(--flomo-green-soft);
}
.fl-journal-entry strong { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-weight: 500; font-size: 15px; }
.fl-journal-entry small { display: block; margin-top: 4px; }
.fl-journal-entry em { font-style: normal; color: var(--flomo-green); margin-left: 10px; }
.fl-journal-stats, .fl-journal-chart { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); text-align: center; }
.fl-journal-stats { color: var(--flomo-text-soft); font-size: 12px; border-radius: 10px; background: var(--flomo-green-soft); padding: 15px 0; }
.fl-journal-stats b { display: block; font-size: clamp(17px, 3vw, 25px); color: var(--flomo-green); font-variant-numeric: tabular-nums; }
.fl-journal-chart { grid-template-columns: repeat(12, minmax(0,1fr)); align-items: end; margin: 12px 0 20px; }
.fl-journal-chart button {
  font: inherit; font-size: 12px; color: var(--flomo-text-soft); border: none; background: transparent;
  display: flex; align-items: center; justify-content: end; flex-direction: column; height: 123px; padding: 0; cursor: pointer;
}
.fl-journal-chart button:hover { color: var(--flomo-green); background: var(--flomo-hover); }
.fl-journal-chart i { background: var(--flomo-green); opacity: .76; width: min(52%, 24px); border-radius: 4px 4px 1px 1px; margin: 5px 0; }
.fl-journal-chart button:hover i { opacity: 1; }
.fl-archive { margin-top: 16px; }
.fl-journal .fl-archive { margin: 0; padding: 0; border: none; }
.fl-journal .fl-archive h3 { margin-top: 0; }
.fl-archive input { accent-color: var(--flomo-green); }
.fl-archive summary, .fl-references summary { cursor: pointer; color: var(--flomo-green); font-weight: 500; }
.fl-references { flex-basis: 100%; min-width: 0; padding: 6px; max-height: 180px; overflow-y: auto; }
.fl-references button { display: block; width: 100%; text-align: left; overflow-wrap: anywhere; white-space: normal; }
.fl-root .fl-block-menu { max-height: 80%; overflow-y: auto; }
@media (max-width: 720px) {
  /* Expanded date tags must not push the entire reading area off screen. */
  .fl-sidebar .fl-tag-branch { flex-direction: row; align-items: center; }
  .fl-sidebar .fl-tag-list { order: 1; flex: none; }
  .fl-sidebar .fl-tag-row { padding-left: 8px !important; }
}
@media (max-width: 640px) {
  .fl-journal, .fl-archive { padding: 12px; font-size: 13px; }
  .fl-journal > nav { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .fl-journal > nav button { padding: 6px 2px; }
  .fl-journal-entry { grid-template-columns: 54px 1fr; }
  .fl-journal-entry time { padding-inline: 2px; }
  .fl-journal-entry > span { padding-left: 15px; }
  .fl-journal-chart button { font-size: 10px; white-space: nowrap; }
  .fl-journal-filter input[type=search] { font-size: 16px; }
}
.fl-md-run { line-height: inherit; font-size: inherit; }
.fl-md-progress:not([hidden]) { display: block; width: 100%; height: 3px; border: none; margin-bottom: 3px; accent-color: var(--flomo-green); }
.fl-md-progress::-webkit-progress-bar { background: var(--flomo-border); }
.fl-md-progress::-webkit-progress-value { background: var(--flomo-green); }
.fl-md-run .fl-md-row { line-height: inherit; }
.fl-outline-head select, .fl-annotation textarea { font: inherit; color: inherit; padding: 5px; background: var(--flomo-bg); border: 1px solid var(--flomo-border); border-radius: 6px; }
.fl-annotation { flex-basis: 100%; padding: 6px; }
.fl-annotation textarea { display: block; width: 100%; min-height: 58px; margin: 6px 0; resize: vertical; }
.fl-root [data-color=mint] { --node-color: #1ba966; }
.fl-root [data-color=blue] { --node-color: #438bde; }
.fl-root [data-color=gold] { --node-color: #ecad1b; }
.fl-root [data-color=rose] { --node-color: #de7395; }
.fl-root .fl-annotation button[data-color], .fl-root .fl-outline-row[data-color] > .fl-outline-content {
  background: color-mix(in srgb, var(--node-color, transparent) 15%, transparent); border-radius: 6px;
}
.fl-root .fl-annotation button[aria-pressed=true] { outline: 1px solid var(--flomo-green); }
.fl-node-note { color: var(--flomo-text-soft); font: 13px/1.6 var(--flomo-font); white-space: pre-wrap; overflow-wrap: anywhere; padding: 0 7px 5px; }
.fl-root [data-keyboard=true] .fl-memo-edit-bar {
  position: fixed; z-index: 30; left: 0; width: 100%; bottom: var(--flomo-kb); background: var(--flomo-bg); padding: 6px;
}
.fl-root :is(.fl-image-dialog,.fl-history)::backdrop { background: var(--flomo-scrim); }
.fl-root :is(.fl-image-dialog,.fl-history) :is(header,footer,label) {
  display: flex; align-items: center; gap: 8px; justify-content: space-between; margin: 6px 0;
}
.fl-root :is(.fl-image-dialog,.fl-history) :is(input,select) {
  min-width: 0; flex: 1; max-width: 100%; background: var(--flomo-bg-sunken); color: inherit;
  font: inherit; border: 1px solid var(--flomo-border-strong); border-radius: 6px; padding: 6px;
}
.fl-root :is(.fl-image-dialog,.fl-history,.fl-md-find,.fl-block-menu) button {
  padding: 6px 9px; font: 13px/1.5 var(--flomo-font); border-radius: 6px; background: var(--flomo-green-soft);
  color: var(--flomo-green); border: none; cursor: pointer;
}
.fl-root :is(.fl-image-dialog,.fl-history,.fl-md-find) button:disabled { opacity: .46; cursor: default; }
.fl-image-dialog footer button:last-child { color: var(--flomo-danger); }
.fl-conflict-notice { flex-wrap: wrap; }
.fl-conflict-notice select {
  color: inherit; background: var(--flomo-bg-sunken); border: 1px solid var(--flomo-border-strong);
  border-radius: 6px; padding: 5px; max-width: 100%; min-width: 0; font: inherit;
}
.fl-conflict textarea {
  width: 100%; box-sizing: border-box; min-height: 9rem; resize: vertical; padding: 10px;
  font: 14px/1.7 var(--flomo-font); border-radius: 6px; color: inherit;
  background: var(--flomo-bg-sunken); border: 1px solid var(--flomo-border-strong);
}
.fl-conflict .fl-version-diff pre { max-height: 23vh; }
.fl-conflict footer { flex-wrap: wrap; }
.fl-version-diff { display: grid; gap: 10px; grid-template-columns: minmax(0,1fr) minmax(0,1fr); margin-block: 12px; }
.fl-version-diff pre {
  max-height: 41vh; overflow: auto; font: 14px/1.7 var(--flomo-font); background: var(--flomo-bg-sunken);
  border-radius: 7px; white-space: pre-wrap; overflow-wrap: anywhere; padding: 8px; margin: 5px 0;
}
.fl-version-diff [data-changed=true], .fl-match mark { background: var(--flomo-green-soft); color: var(--flomo-green); }
.fl-version-diff > :first-child [data-changed=true] { background: #de96381f; color: inherit; }

/* Only the image stage scrolls. Controls remain reachable on tall screenshots. */
.fl-zoomable { cursor: zoom-in; }
.fl-zoomable:focus-visible { outline: 2px solid var(--flomo-green); outline-offset: 2px; }

.fl-lightbox[open] {
  position: fixed; inset: 0; display: flex; flex-direction: column;
  width: 100%; height: 100%; height: 100dvh; max-width: none; max-height: none;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  margin: 0; border: 0; overflow: hidden; overscroll-behavior: contain;
  color: #fff; background: transparent; font: 14px/1.4 var(--flomo-font); white-space: normal;
}
.fl-lightbox::backdrop { background: rgba(17, 20, 23, .94); }
.fl-lightbox-head, .fl-lightbox-nav {
  display: flex; align-items: center; justify-content: center; flex: none; gap: 8px;
  padding: 8px 14px; user-select: none;
}
.fl-lightbox-head span { flex: 1; min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.fl-lightbox-nav span { min-width: 76px; text-align: center; font-variant-numeric: tabular-nums; }
.fl-root .fl-lightbox button {
  display: flex; align-items: center; justify-content: center; flex: none;
  min-width: 44px; height: 44px; padding-inline: 10px; margin: 0; color: inherit; border: none;
  font: inherit; border-radius: 10px; background: transparent; cursor: pointer;
}
.fl-root .fl-lightbox button:disabled { opacity: .45; cursor: default; }
.fl-root .fl-lightbox button:enabled:hover { color: #fff; background: #ffffff21; }
.fl-lightbox button:focus-visible { outline: 2px solid #fff; }
.fl-lightbox svg { width: 22px; height: 22px; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; fill: none; }

.fl-lightbox-stage {
  display: flex; flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain;
  margin: 0 12px 12px; cursor: zoom-out;
}
.fl-lightbox-stage[data-swipe=true] { touch-action: pan-y pinch-zoom; }
.fl-lightbox-stage img {
  flex: none; margin: auto; max-height: 100%; max-width: 100%; width: auto; height: auto;
  border-radius: 5px; cursor: zoom-in;
}
.fl-lightbox-stage span { margin: auto; cursor: default; }
.fl-lightbox[data-natural=true] img { max-width: none; max-height: none; cursor: zoom-out; }

.fl-md-table {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  margin: 0.6em 0;
  border-collapse: collapse;
  font-size: 14px;
}

.fl-md-table th,
.fl-md-table td {
  border: 1px solid var(--flomo-border-strong);
  padding: 5px 12px;
}

.fl-md-table th { background: var(--flomo-bg-sunken); font-weight: 600; }

del { color: var(--flomo-text-faint); }

.fl-md-u { text-decoration: underline; text-underline-offset: 3px; }

/* flomo's highlight: a warm yellow band behind the text. */
.fl-md-mark {
  background: var(--flomo-highlight);
  color: inherit;
  padding: 0 2px;
  border-radius: 3px;
}

.fl-quote {
  margin: 0.6em 0;
  padding: 2px 0 2px 12px;
  border-left: 3px solid var(--flomo-border-strong);
  color: var(--flomo-text-soft);
}

/* white-space: pre overrides the body's pre-wrap, so a long line of code
   scrolls sideways rather than wrapping into something the user did not write. */
.fl-code {
  margin: 0.6em 0;
  padding: 10px 12px;
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg-sunken);
  overflow-x: auto;
  font-family: var(--flomo-mono);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre;
  tab-size: 2;
}

.fl-code code {
  background: transparent;
  padding: 0;
  font-size: inherit;
  border-radius: 0;
}
.fl-code-wrap {
  margin: .6em 0; border-radius: 9px; border: 1px solid var(--flomo-border);
  background: var(--flomo-bg-sunken); overflow: hidden; min-width: 0;
}
.fl-code-wrap .fl-code { margin: 0; padding: 11px 14px 14px; font-size: 13px; }
.fl-code-head {
  display: flex; align-items: center; justify-content: space-between; min-height: 32px;
  padding: 2px 8px 2px 14px; font: 12px/1.4 var(--flomo-mono); color: var(--flomo-text-soft);
  border-bottom: 1px solid var(--flomo-border); user-select: none;
}
.fl-code-head > span { margin-right: auto; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fl-code-head button {
  display: flex; align-items: center; gap: 5px; font: 12px/1.5 var(--flomo-font); border: 0; border-radius: 5px;
  padding: 4px 6px; color: inherit; background: transparent; cursor: pointer; flex: none;
}
.fl-inline-math { display: inline-block; max-width: 100%; vertical-align: middle; overflow-x: auto; overflow-y: hidden; }
.fl-inline-math math { font-size: 1.06em; }
.fl-footnote {
  display: flex; align-items: baseline; gap: .55em; font-size: .91em;
  color: color-mix(in srgb, var(--flomo-text-soft) 65%, var(--flomo-text));
  border-top: 1px solid var(--flomo-border); margin: 1em 0 0; padding: .55em 0 0; scroll-margin: 4em;
}
.fl-footnote + .fl-footnote { border-top: none; margin-top: 0; padding-top: .15em; }
.fl-footnote > span:last-child { min-width: 0; }
.fl-fn-number { flex: none; white-space: nowrap; font-variant-numeric: tabular-nums; }
.fl-fn-link {
  border: none; cursor: pointer; font: inherit; line-height: 1.4; font-weight: 600;
  min-width: 1.45em; padding: 0 .32em; border-radius: 4px; background: var(--flomo-green-soft);
  color: color-mix(in srgb, var(--flomo-green) 69%, var(--flomo-text));
}
.fl-fn-link:hover { text-decoration: underline; }
.fl-footnote .fl-fn-link { margin-left: .4em; }
.fl-footnote:focus, .fl-fn-link:focus-visible { outline: 2px solid var(--flomo-green); outline-offset: 2px; }
.fl-code[data-wrap=true] { white-space: pre-wrap; overflow-wrap: anywhere; }
.fl-code-expand {
  display: block; width: 100%; padding: 7px 12px; font: 13px/1.5 var(--flomo-font);
  color: var(--flomo-text-soft); background: none; border: 0; border-top: 1px solid var(--flomo-border); cursor: pointer;
}
.fl-code-head button:is(:hover, :focus-visible, [aria-pressed=true]), .fl-code-expand:is(:hover, :focus-visible) {
  color: var(--flomo-green); background: var(--flomo-green-soft);
}
.fl-code :is([data-syntax=comment],[data-syntax=quote]) { color: var(--flomo-text-soft); font-style: italic; }
.fl-code :is([data-syntax=keyword],[data-syntax=selector-tag],[data-syntax=meta],[data-syntax=operator]) {
  color: color-mix(in srgb, #af59c9 75%, var(--flomo-text));
}
.fl-code :is([data-syntax=literal],[data-syntax=number],[data-syntax=symbol],[data-syntax=built_in],[data-syntax=type]) {
  color: color-mix(in srgb, #db6028 75%, var(--flomo-text));
}
.fl-code :is([data-syntax=attr],[data-syntax=attribute],[data-syntax=title],[data-syntax=name],[data-syntax=section],[data-syntax=variable]) {
  color: color-mix(in srgb, #247be3 76%, var(--flomo-text));
}
.fl-code :is([data-syntax=string],[data-syntax=regexp],[data-syntax=addition],[data-syntax=link]) {
  color: color-mix(in srgb, #009267 70%, var(--flomo-text));
}
.fl-code [data-syntax=deletion] { color: var(--flomo-danger); }

/* The full stamp sits above the body, like flomo's cards — with no day
   headings in the feed, the date belongs to the note itself. */
.fl-memo-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  /* The row gap only shows when the head wraps, which is the chapters entry
     on a phone: a small one, so the two lines read as one stamp. */
  gap: 4px 10px;
  /* Clear of the ... button in the card's top-right corner, so a head that
     reaches across — one with the chapters entry — wraps before it instead
     of running under it. */
  padding-right: 38px;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

.fl-memo-stamp { font-variant-numeric: tabular-nums; }

.fl-memo-pin { color: var(--flomo-green); font-size: 11px; }
.fl-memo-edited { font-size: 11px; }

/* A long note offers its chapters on the card — how many, how long a read —
   and is a way in to the page that lays them out beside the text. */
.fl-memo-chapters {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: var(--flomo-text-soft);
  text-decoration: underline dotted;
  text-underline-offset: 3px;
  cursor: pointer;
}
.fl-memo-chapters:hover { color: var(--flomo-green); text-decoration-style: solid; }

/* A #tag reads as a pill: light blue, rounded, the way flomo paints it. */
.fl-memo-tag {
  display: inline-block;
  padding: 1px 8px;
  margin: 0 1px;
  border-radius: 999px;
  background: var(--flomo-blue-soft);
  color: var(--flomo-blue);
  font-size: 13px;
  line-height: 1.6;
  cursor: pointer;
}

.fl-memo-tag:hover {
  background: var(--flomo-mark-blue);
  color: var(--flomo-blue-strong);
}

/* An @-mention memo reference renders as flomo's MEMO> chip: amber, compact,
   clickable into the referenced note's own page. */
.fl-memo-ref {
  display: inline-block;
  padding: 1px 7px;
  margin: 0 1px;
  border-radius: 999px;
  background: var(--flomo-highlight);
  color: var(--flomo-highlight-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.fl-memo-ref:hover { background: var(--flomo-ref-hover); }

/* A [[link]] is prose that happens to be navigable, so it reads as emphasis
   rather than as a tag: green and underlined on hover, not grey. */
.fl-memo-link { color: var(--flomo-green); cursor: pointer; }
.fl-memo-link:hover { text-decoration: underline; }

.fl-link-list { display: flex; flex-direction: column; gap: 1px; }

.fl-link-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--flomo-radius-sm);
  background: transparent;
  color: var(--flomo-text);
  font: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

.fl-link-row:hover { background: var(--flomo-hover); }

.fl-review-note code,
.fl-recovery-hint code {
  font-family: var(--flomo-mono);
  font-size: 0.92em;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--flomo-bg-sunken);
}

.fl-more {
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--flomo-text-faint);
  cursor: pointer;
}

.fl-more:hover { background: var(--flomo-hover); color: var(--flomo-text); }

/* flomo's more-menu: a card dropped under the ... button, grouped actions, a
   red delete, and the counts in a footer. */
.fl-memo-menu {
  position: absolute;
  top: 40px;
  right: 10px;
  z-index: 30;
  width: 200px;
  max-height: min(78dvh, 560px);
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 10px;
  background: var(--flomo-bg);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
}

.fl-memo-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--flomo-text);
  font: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}

.fl-memo-menu-item:hover { background: var(--flomo-hover); }

.fl-memo-menu-item svg { flex: none; color: var(--flomo-text-soft); }

.fl-memo-menu-item-danger,
.fl-memo-menu-item-danger:hover { color: var(--flomo-danger); background: transparent; }

.fl-memo-menu-item-danger:hover { background: var(--flomo-danger-soft); }

.fl-memo-menu-divider {
  border: 0;
  border-top: 1px solid var(--flomo-border);
  margin: 6px 4px;
}

.fl-memo-menu-foot {
  padding: 8px 10px 2px;
  border-top: 1px solid var(--flomo-border);
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.9;
  color: var(--flomo-text-faint);
}

.fl-memo-edit {
  display: flex;
  flex-direction: column;
  gap: 8px;
  --flomo-memo-rows: calc(var(--flomo-memo-max-lines, 25) + var(--flomo-memo-extra-lines, 3));
}

.fl-memo-edit textarea {
  width: 100%;
  min-height: 150px;
  max-height: 480px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  padding: 8px 10px;
  font: inherit;
  font-size: var(--flomo-size);
  line-height: var(--flomo-leading, 1.78);
  resize: none;
  /* Past the cap the draft scrolls: the rail stays subtle but is visible, so
     a long note shows that there is more below the fold. */
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--flomo-border-strong) transparent;
  color: inherit;
  background: var(--flomo-bg);
  outline: 0;
}

.fl-memo-edit textarea::-webkit-scrollbar { width: 6px; }
.fl-memo-edit textarea::-webkit-scrollbar-track { background: transparent; }
.fl-memo-edit textarea::-webkit-scrollbar-thumb { background: var(--flomo-border-strong); border-radius: 3px; }
.fl-memo-edit textarea::-webkit-scrollbar-thumb:hover { background: var(--flomo-text-faint); }

.fl-memo-edit textarea:focus { border-color: var(--flomo-green); }

/* The editor's bottom bar: tools on the left, then count, cancel, save —
   the composer's arrangement carried over. */
.fl-memo-edit-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
}

.fl-edit-count {
  margin-left: auto;
  font-size: 12px;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

.fl-memo-edit-actions { display: flex; gap: 8px; }

.fl-editor-mode, .fl-outline-head, .fl-outline-head nav, .fl-outline-head > div,
.fl-outline-tools, .fl-template-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.fl-editor-mode, .fl-outline-head { justify-content: space-between; margin-bottom: 10px; }
.fl-editor-mode, .fl-outline { container-type: inline-size; font-size: 13px; color: var(--flomo-text-soft); }
.fl-editor-mode button, .fl-outline button {
  background: transparent;
  color: inherit;
  border: 0;
  border-radius: var(--flomo-radius-sm);
  font: inherit;
  padding: 6px 8px;
  cursor: pointer;
}
.fl-editor-mode button:enabled:hover, .fl-outline button:enabled:hover {
  background: var(--flomo-hover);
  color: var(--flomo-green);
}
.fl-editor-mode button:disabled, .fl-outline button:disabled { opacity: 0.48; cursor: default; }
.fl-mode-switch { display: flex; gap: 2px; background: var(--flomo-input-bg); border-radius: 8px; padding: 3px; }
.fl-mode-switch button { display: flex; gap: 5px; align-items: center; font-size: 12px; padding: 4px 10px; }
.fl-mode-switch button[aria-pressed=true] {
  background: var(--flomo-bg);
  color: var(--flomo-green);
  font-weight: 600;
  box-shadow: 0 1px 3px #0001;
}
.fl-mode-icon { display: inline-flex; align-items: center; color: var(--flomo-text-soft); flex: none; }
.fl-mode-icon[data-outline=true] { color: var(--flomo-green); }
.fl-mode-switch .fl-mode-icon { color: inherit; }
.fl-editor-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; margin-left: auto; }
.fl-md-choice, .fl-md-eye {
  display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 7px;
  color: var(--flomo-text-soft); border-radius: 6px; position: relative;
}
.fl-md-choice:hover, .fl-md-choice:focus-within { background: var(--flomo-hover); color: var(--flomo-green); }
.fl-md-choice:focus-within { outline: 1px solid var(--flomo-green); }
.fl-md-choice select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.fl-md-workspace { container-type: inline-size; display: grid; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.fl-md-source { position: relative; min-width: 0; }
.fl-directory { display: none; }
.fl-md-find { padding: 8px; background: var(--flomo-bg-sunken); border-radius: 9px; }
.fl-quote[data-alert] {
  --note-color: var(--flomo-blue);
  border-color: var(--note-color); color: var(--flomo-text); border-radius: 5px;
  padding: 10px 14px; background: color-mix(in srgb, var(--note-color) 7%, var(--flomo-bg));
}
.fl-alert-head {
  display: inline-flex; vertical-align: top; align-items: center; gap: 6px; width: 100%;
  color: color-mix(in srgb, var(--note-color) 68%, var(--flomo-text)); font-weight: 600;
}
.fl-alert-name { flex: 1; min-width: 0; }
.fl-alert-head button {
  display: grid; place-items: center; width: 28px; height: 26px; cursor: pointer;
  background: transparent; color: inherit; border: 0; padding: 0; border-radius: 5px;
}
.fl-alert-head button:is(:hover, :focus-visible) { background: color-mix(in srgb, var(--note-color) 13%, transparent); }
.fl-alert-head button[aria-expanded=false] svg { transform: rotate(-90deg); }
.fl-embed {
  margin: 8px 0; padding: 8px 12px; border-left: 3px solid var(--flomo-green);
  background: var(--flomo-bg); border-radius: 0 7px 7px 0; line-height: 1.65;
  max-height: 20em; overflow: auto; overflow-wrap: anywhere; cursor: auto;
}
.fl-root .fl-embed > button:first-child {
  display: block; color: var(--flomo-green); padding: 0; background: transparent;
  border: 0; font-size: 12px; line-height: 1.8; cursor: pointer; text-align: left;
}
.fl-embed > button:hover, .fl-embed-candidates button:hover { text-decoration: underline; }
.fl-embed-candidates { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
.fl-root .fl-embed-candidates button {
  color: var(--flomo-text); background: transparent; border: 1px solid var(--flomo-border-strong);
  padding: 4px 7px; border-radius: 5px; font-size: 12px; text-align: left;
}
.fl-embed .fl-embed { display: none; }
.fl-md-row .fl-embed .fl-md-table :is(th, td) { cursor: text; }
.fl-heading-target {
  scroll-margin-block: 3em; color: var(--flomo-text);
  background: var(--flomo-green-soft); box-shadow: -3px 0 var(--flomo-green); padding-left: 8px;
}
.fl-block-preview { display: block; text-align: center; overflow: auto; padding: 14px; line-height: 1.6; font-size: 18px; }
.fl-block-preview > img { display: block; max-width: 100%; max-height: 500px; margin: auto; border-radius: 5px; }
.fl-block-preview math { font-family: math; margin: auto; }
.fl-quote[data-alert=TIP] { --note-color: var(--flomo-green); }
.fl-quote[data-alert=IMPORTANT] { --note-color: #8862cc; }
.fl-quote[data-alert=SUCCESS] { --note-color: #128882; }
.fl-quote[data-alert=QUESTION] { --note-color: #ae8915; }
.fl-quote[data-alert=WARNING] { --note-color: #c37e19; }
.fl-quote[data-alert=CAUTION] { --note-color: var(--flomo-danger); }
.fl-wiki-preview {
  position: fixed; z-index: 48; pointer-events: none; background: var(--flomo-bg); color: var(--flomo-text);
  width: min(316px, 95vw); padding: 13px; font: 13px/1.7 var(--flomo-font); border-radius: 10px;
  box-shadow: 0 5px 25px #13241f1f; border: 1px solid var(--flomo-border); overflow: hidden; max-height: 200px;
}
.fl-wiki-preview strong { color: var(--flomo-green); }
.fl-wiki-preview div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 6px; }
.fl-wiki-preview small { color: var(--flomo-text-soft); }
.fl-md-find input { flex: 1 1 130px; min-width: 0; max-width: 100%; }
.fl-md-table .fl-inline-cell {
  font: inherit; color: inherit; background: var(--flomo-bg); padding: 1px 5px; border-radius: 4px;
  width: 10em; max-width: 50vw; border: 1px solid var(--flomo-green); outline: none;
}
.fl-match { font-size: 13px; padding: 6px 3px; overflow-wrap: anywhere; }
.fl-md-row { position: relative; }
.fl-md-live[data-rows] { padding-left: 24px; }
.fl-root .fl-md-row > :is(.fl-grip,.fl-fold) {
  color: var(--flomo-text-soft); border: 0; padding: 0; border-radius: 5px;
  background: transparent; position: absolute; top: 1px; left: -22px; height: 26px; width: 21px;
  font: 15px/1 var(--flomo-font); cursor: grab; opacity: 0;
}
.fl-root .fl-md-row > .fl-fold { cursor: pointer; opacity: 1; top: 5px; }
.fl-md-row:has(.fl-fold) > .fl-grip { left: auto; right: 0; top: 4px; }
.fl-md-row:has(.fl-fold) > .fl-md-h { padding-right: 22px; }
.fl-grip::after { content: '⠿'; }
.fl-fold::after { content: '▾'; }
.fl-fold[aria-expanded=false]::after { content: '▸'; color: var(--flomo-green); }
.fl-root .fl-md-row:hover > .fl-grip, .fl-root .fl-md-row > .fl-grip:focus-visible { opacity: 1; }
.fl-md-live [data-drop=before] { box-shadow: inset 0 2px var(--flomo-green); }
.fl-md-live [data-drop=after] { box-shadow: inset 0 -2px var(--flomo-green); }
.fl-block-menu {
  display: flex; gap: 4px; position: absolute; z-index: 4; left: 16px; border: 1px solid var(--flomo-border);
  border-radius: 8px; padding: 4px; box-shadow: 0 4px 12px #0001; background: var(--flomo-bg);
}
@container (min-width: 650px) {
  .fl-md-workspace[data-directory=true] .fl-md-source { width: calc(100% - 164px); justify-self: end; grid-area: 1 / 1; }
  .fl-directory {
    display: flex; flex-direction: column; grid-area: 1 / 1; width: 154px; contain: size; overflow: auto;
    border-right: 1px solid var(--flomo-border); padding: 0 9px 0 0; scrollbar-width: thin;
  }
}
@media (max-width: 720px) {
  .fl-directory-toggle { display: none; }
  .fl-version-diff { grid-template-columns: minmax(0,1fr); }
  .fl-version-diff pre { max-height: 20vh; }
}
.fl-root [data-keyboard=true] :is(.fl-composer-tools,.fl-outline-tools) {
  position: fixed; z-index: 30; left: 0; width: 100%; margin: 0; padding: 4px 8px;
  bottom: var(--flomo-kb); background: var(--flomo-bg); border-top: 1px solid var(--flomo-border);
  box-shadow: 0 -4px 12px #0001;
}
.fl-root [data-keyboard=true] .fl-outline-tools { flex-wrap: nowrap; white-space: nowrap; overflow-x: auto; }
.fl-root [data-keyboard=true] :is(.fl-md-live,.fl-outline-body) { max-height: var(--flomo-work-height); scroll-padding-bottom: 50px; }
.fl-md-plain, .fl-md-plain .fl-md-clip { display: contents; }
.fl-md-plain textarea { display: block; line-height: var(--flomo-leading, 1.78); tab-size: 2; }
.fl-composer:not(.fl-composer-tall) .fl-md-plain textarea { max-height: 320px; }
.fl-md-live {
  position: relative; overflow: auto; min-height: 150px; max-height: 320px; padding: 2px;
  cursor: text; scrollbar-width: thin; overflow-anchor: none; color: var(--flomo-text);
  font: var(--flomo-size)/var(--flomo-leading, 1.8) var(--flomo-font); tab-size: 2;
}
.fl-composer-tall .fl-md-live, .fl-composer[data-writing=true] .fl-md-live { height: 70vh; max-height: 70vh; }
.fl-memo-edit .fl-md-live {
  border: 1px solid var(--flomo-border-strong); border-radius: var(--flomo-radius-sm);
  padding: 8px 10px;
}
.fl-memo-edit .fl-md-live[data-rows] { padding-left: 24px; }
/* Use the rendered line height, including soft wraps. The 18px covers padding and borders. */
.fl-root .fl-memo-edit :is(.fl-md-live, .fl-md-plain textarea) {
  min-height: 0;
  max-height: calc(var(--flomo-memo-rows) * 1lh + 18px);
}
.fl-memo-edit .fl-md-live::after {
  content: '';
  display: block;
  height: calc(var(--flomo-memo-extra-lines, 3) * 1lh);
}
.fl-memo-edit .fl-md-plain textarea {
  /* scrollHeight includes padding but excludes the two 1px borders. */
  --flomo-source-room: calc(var(--flomo-memo-extra-lines, 3) * 1lh + 2px);
}
.fl-root .fl-memo-edit[data-keyboard=true] :is(.fl-md-live, .fl-md-plain textarea) {
  max-height: min(var(--flomo-work-height), calc(var(--flomo-memo-rows) * 1lh + 18px));
}
.fl-memo-edit .fl-md-live:focus-within { border-color: var(--flomo-green); }
.fl-md-live .fl-md-clip { position: relative; overflow: clip; }
.fl-md-live[data-rows] .fl-md-clip:focus-within {
  background: color-mix(in srgb, var(--flomo-green-soft) 42%, transparent);
  border-radius: 4px;
}
.fl-md-live .fl-md-clip[data-active=false] { height: 0; }
.fl-md-measure, .fl-root .fl-md-live .fl-md-clip textarea {
  display: block; white-space: pre-wrap; overflow-wrap: break-word; word-break: normal;
  padding: 0; border: 0; width: 100%; min-height: 0; max-height: none;
  font: inherit; letter-spacing: inherit; tab-size: 2;
}
.fl-md-measure { visibility: hidden; pointer-events: none; user-select: none; }
.fl-md-clip[data-inline=true] .fl-md-measure[data-start] { position: absolute; inset: 0; }
.fl-root .fl-md-clip[data-inline=true] textarea { opacity: 0; pointer-events: none; }
.fl-md-inline { position: relative; white-space: pre-wrap; cursor: text; min-height: var(--flomo-line, 27px); }
.fl-md-inline:not(.fl-md-h) { font: inherit; }
.fl-md-row > .fl-quote[data-alert] { margin-block: 3px; }
.fl-md-inline.fl-md-h { margin: 0; padding: 4px 0; }
.fl-md-inline :is(.fl-memo-tag, .fl-memo-link, .fl-md-a) { cursor: text; }
.fl-md-live ::highlight(flomoMarkdownDrag) { background-color: Highlight; color: HighlightText; }
.fl-md-caret {
  pointer-events: none; border-left: 1px solid var(--flomo-text); margin-right: -1px;
  animation: fl-caret 1s steps(1) infinite;
}
@keyframes fl-caret { 50% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .fl-md-caret { animation: none; } }
.fl-md-measure.fl-md-hit {
  visibility: visible; pointer-events: auto; user-select: text; position: relative; z-index: 1; opacity: 0;
}
.fl-md-prefix, .fl-root .fl-md-live .fl-md-clip textarea {
  position: absolute; top: 0; left: 0; overflow: hidden; background: transparent; border-radius: 0;
}
.fl-md-row { display: flow-root; min-height: var(--flomo-line, 27px); font-size: inherit; line-height: inherit; }
.fl-md-row > :is(.fl-md-h, .fl-md-list, .fl-quote, .fl-code, .fl-md-table),
.fl-md-row .fl-md-list > li { margin-block: 0; }
.fl-md-row > .fl-md-h { padding: 4px 0; }
.fl-md-row > .fl-md-table, .fl-md-row > .fl-code-wrap { margin-block: 4px; }
.fl-md-row .fl-md-table :is(th, td) { cursor: pointer; }
.fl-md-row .fl-md-table :is(th, td):hover { background: var(--flomo-green-soft); }
.fl-md-row .fl-md-img { max-height: 250px; }
.fl-md-row .fl-memo-tag, .fl-md-row .fl-memo-link, .fl-md-row .fl-md-a { cursor: text; }
@media (max-width: 720px), (pointer: coarse) {
  .fl-md-live { font-size: 16px; line-height: 29px; }
  .fl-md-row { min-height: 29px; }
}
.fl-md-preview {
  min-width: 0; border-top: 1px solid var(--flomo-border); padding: 14px 4px;
  max-height: 38vh; overflow: auto; scrollbar-width: thin;
}
.fl-md-preview > :first-child { margin-top: 0; }
.fl-md-preview > :last-child { margin-bottom: 0; }
/* Let the browser skip layout and paint for distant text. Keep media,
   interactive controls and link targets available at their exact positions. */
.fl-md-preview[data-long=true] > .fl-para:not(:has(*)) {
  content-visibility: auto; contain-intrinsic-block-size: auto 2lh;
}
.fl-root .fl-command-panel {
  padding: 0; width: min(470px, 94vw); color: var(--flomo-text); background: var(--flomo-bg);
  font: 14px/1.5 var(--flomo-font); margin: auto; border: 1px solid var(--flomo-border);
  border-radius: 14px; box-shadow: 0 15px 55px #142a2426; max-height: 88dvh;
}
.fl-command-panel::backdrop { background: var(--flomo-scrim); }
.fl-command-panel header, .fl-command-panel footer {
  display: flex; align-items: center; gap: 10px; padding: 11px 15px; justify-content: space-between;
  border-bottom: 1px solid var(--flomo-border);
}
.fl-command-panel footer { border: 0; border-top: 1px solid var(--flomo-border); font-size: 13px; }
.fl-command-panel [role=listbox] { max-height: min(48dvh, 356px); padding: 6px; overflow: auto; overscroll-behavior: contain; }
.fl-root .fl-command-panel button:not(.fl-button) {
  cursor: pointer; background: none; border: 0; color: var(--flomo-green); border-radius: 7px; font: inherit; padding: 5px 8px;
}
.fl-root .fl-command-panel [role=listbox] button {
  display: flex; align-items: center; justify-content: space-between; width: 100%;
  padding: 9px 11px; text-align: left; color: var(--flomo-text); gap: 5px; overflow-wrap: anywhere;
}
.fl-command-panel button:focus-visible { outline: 2px solid var(--flomo-green); }
.fl-command-panel small, .fl-command-panel p, .fl-command-panel [role=status] { color: var(--flomo-text-soft); font-size: 12px; }
.fl-command-panel p { padding: 16px; text-align: center; }
.fl-root .fl-command-panel button:is([aria-selected=true],[aria-pressed=true],:hover):not(.fl-button) {
  background: var(--flomo-green-soft); color: var(--flomo-green);
}
.fl-root .fl-command-panel header input {
  flex: 1; min-width: 0; background: none; color: inherit; padding: 4px 0; font: 16px var(--flomo-font); border: 0; outline: 0;
}
.fl-snippets label, .fl-snippets > small { display: block; padding: 0 16px; margin: 12px 0; }
.fl-snippet-list { max-height: 16dvh; overflow-y: auto; padding: 8px; }
.fl-snippet-list > div { display: flex; justify-content: space-between; }
.fl-snippet-list button:disabled { opacity: .35; }
.fl-root .fl-command-panel .fl-snippets :is(input, textarea) {
  display: block; margin-top: 5px; width: 100%; min-height: 0; height: auto; resize: vertical; border-radius: 7px;
  border: 1px solid var(--flomo-border-strong); padding: 8px; font: 14px/1.5 var(--flomo-font);
  background: var(--flomo-bg-sunken); color: inherit; outline-color: var(--flomo-green);
}
.fl-direct-setting { display: flex; align-items: center; gap: 7px; font-size: 14px; margin: 12px 0; }
.fl-direct-setting input { accent-color: var(--flomo-green); }
.fl-memo-body [data-source-line] { cursor: text; }
.fl-memo-body table[data-source-line] :is(th,td) { cursor: cell; }
.fl-md-selection {
  display: flex; align-items: center; gap: 1px; padding: 3px; position: absolute;
  z-index: 4; transform: translateX(-50%); max-width: 100%;
  background: var(--flomo-bg); border: 1px solid var(--flomo-border);
  border-radius: 9px; box-shadow: 0 3px 15px #122c2520;
}
.fl-md-selection > button {
  background: none; border: 0; color: var(--flomo-text); border-radius: 6px; cursor: pointer;
  padding: 0; height: 31px; width: 33px; min-width: 0; font: 15px/1 var(--flomo-font);
}
.fl-md-selection > button:is(:hover, :focus-visible, [aria-pressed=true]) { background: var(--flomo-green-soft); color: var(--flomo-green); }
.fl-md-selection > button code { white-space: nowrap; font: 12px var(--flomo-mono); }
@media (pointer: coarse) { .fl-md-selection > button { height: 36px; } }
@container (min-width: 620px) {
  .fl-composer:not(.fl-composer-tall) .fl-md-workspace[data-preview=true] .fl-md-plain textarea { max-height: 48vh; min-height: 240px; }
  .fl-md-workspace[data-preview=true] .fl-md-source { grid-column: 1; grid-row: 1; width: 50%; padding-right: 16px; }
  .fl-md-preview {
    grid-column: 1; grid-row: 1; width: 50%; justify-self: end; height: 100%; contain: size;
    border: 0; border-left: 1px solid var(--flomo-border-strong); max-height: none; padding: 4px 8px 4px 18px;
  }
}
@container (max-width: 619px) {
  .fl-composer .fl-md-workspace[data-preview=true] .fl-md-plain textarea { min-height: 28vh; max-height: 36vh; }
  .fl-md-preview { min-height: 100px; font-size: 16px; }
}
.fl-template {
  flex: 1 0 100%;
  min-width: 0;
  padding: 12px;
  background: var(--flomo-bg-sunken);
  border-radius: 8px;
  line-height: 1.8;
}
.fl-editor-mode .fl-template textarea, .fl-composer.fl-composer-tall .fl-template textarea {
  height: 150px;
  min-height: 90px;
  max-height: 50vh;
  resize: vertical;
  color: var(--flomo-text);
  background: var(--flomo-bg);
  border: 1px solid var(--flomo-border-strong);
  border-radius: 6px;
  padding: 6px 10px;
  margin: 8px 0;
}
.fl-template input, .fl-outline input { accent-color: var(--flomo-green); }
.fl-template-toggle[aria-expanded=true] { background: var(--flomo-green-soft); color: var(--flomo-green); }
.fl-template-actions { margin: 6px 0; color: var(--flomo-green); }
.fl-outline-head { margin: 0 0 10px; padding-bottom: 8px; border-bottom: 1px solid var(--flomo-border); }
.fl-outline-head nav button, .fl-outline .fl-outline-add { color: var(--flomo-green); }
.fl-outline-head nav span { display: inline-flex; align-items: center; min-width: 0; }
.fl-outline-head nav button { max-width: 17ch; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fl-outline button[aria-pressed=true], .fl-outline-toc button[aria-current=true] {
  background: var(--flomo-green-soft);
  color: var(--flomo-green);
}
.fl-outline-layout { display: flex; gap: 12px; min-width: 0; }
.fl-outline-toc {
  flex: none;
  width: 23%;
  max-width: 200px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 10px 6px 0;
  border-right: 1px solid var(--flomo-border);
  max-height: 50vh;
  overflow: auto;
  scrollbar-width: thin;
}
.fl-outline-toc strong { margin: 4px 8px 8px; font-size: 12px; font-weight: 500; }
.fl-outline-toc button {
  flex: none;
  text-align: left;
  color: var(--flomo-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 8px;
}
.fl-outline-toc small { font-variant-numeric: tabular-nums; margin-right: 8px; opacity: 0.6; }
.fl-outline-body {
  flex: 1;
  min-width: 0;
  max-height: 50vh;
  min-height: 150px;
  overflow: auto;
  scrollbar-width: thin;
  padding: 2px 0;
  scroll-padding-block: 20px;
}
.fl-memo-edit .fl-outline-body {
  min-height: 0;
  max-height: calc(var(--flomo-memo-rows) * var(--fl-row-height) + 4px);
}
.fl-memo-edit .fl-outline-body::after {
  content: '';
  display: block;
  height: calc(var(--flomo-memo-extra-lines, 3) * var(--fl-row-height));
}
.fl-composer-tall .fl-outline-body { height: 60vh; max-height: 60vh; }
.fl-composer-tall .fl-outline-toc { max-height: 60vh; }
/* The editable and saved versions share the same grid, including the empty
   drag handle column, so switching to edit doesn't move the text. */
.fl-outline-body, .fl-outline-reader {
  --fl-step: 22px;
  --fl-handle: 18px;
  --fl-row-height: 34px;
  --fl-row-size: 15px;
  --fl-guide: var(--flomo-border-strong);
}
.fl-outline-reader { padding: 2px 0; min-width: 0; }
.fl-outline-row {
  --fl-indent: min(calc(var(--outline-depth) * var(--fl-step)), 34%);
  display: flex; align-items: flex-start; position: relative; border-radius: 6px;
  padding-inline-start: var(--fl-indent);
  color: var(--flomo-text); font: var(--fl-row-size)/24px var(--flomo-font);
}
.fl-outline-reader .fl-outline-row { padding-inline-start: calc(var(--fl-indent) + var(--fl-handle)); }
.fl-outline-row[data-root=true][data-branch=true]:not(:first-child) { margin-top: 12px; }
.fl-outline-row[data-root=false]::before {
  content: ''; position: absolute; inset-block: 0; left: calc(var(--fl-handle) + 10px);
  width: var(--fl-indent); pointer-events: none;
  background: repeating-linear-gradient(90deg, var(--fl-guide) 0 1px, transparent 1px var(--fl-step));
}
.fl-outline-body .fl-outline-row:hover { background: var(--flomo-hover); }
.fl-outline-body .fl-outline-row:has(.fl-outline-field textarea:focus) {
  background: var(--flomo-green-soft); box-shadow: inset 2px 0 var(--flomo-green);
}
.fl-outline-row[data-drop=before] { box-shadow: 0 -2px var(--flomo-green); }
.fl-outline-row[data-drop=after] { box-shadow: 0 2px var(--flomo-green); }
.fl-outline-row[data-drop=inside] { box-shadow: inset 0 0 0 1.5px var(--flomo-green); }
.fl-outline-row > :is(.fl-outline-grip,.fl-outline-fold,.fl-outline-spacer,.fl-outline-dot,.fl-outline-check) {
  display: grid; place-items: center; flex: none; height: var(--fl-row-height); min-width: 22px;
  color: var(--flomo-text-soft); padding: 0 2px; border: 0; border-radius: 5px;
  background: transparent; font: 14px/1 var(--flomo-font); font-variant-numeric: tabular-nums;
}
.fl-outline-row button, .fl-outline-check { cursor: pointer; }
.fl-outline-reader .fl-outline-fold:hover { background: var(--flomo-hover); color: var(--flomo-green); }
.fl-outline-row .fl-outline-grip { opacity: 0; cursor: grab; min-width: 0; width: var(--fl-handle); font-size: 15px; }
.fl-outline-row:hover .fl-outline-grip, .fl-outline-grip:focus-visible { opacity: .85; }
.fl-outline-fold svg { fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linejoin: round; }
.fl-outline-fold[aria-expanded=false] svg { transform: rotate(-90deg); }
.fl-outline-bullet { width: 5px; height: 5px; background: currentColor; border-radius: 50%; }
.fl-outline-row[data-root=true] .fl-outline-dot { color: var(--flomo-green); }
.fl-outline-row[data-root=true] .fl-outline-bullet { width: 7px; height: 7px; }
.fl-outline-row > input[type=checkbox] { width: 14px; height: 14px; flex: none; margin: 10px 2px 0; cursor: pointer; }
.fl-outline-check input[type=checkbox] {
  appearance: none; display: grid; place-content: center; width: 15px; height: 15px;
  margin: 0; border: 1.5px solid var(--flomo-text-faint); background: var(--flomo-bg);
  border-radius: 4px; cursor: pointer;
}
.fl-outline-check:hover input[type=checkbox] { border-color: var(--flomo-green); }
.fl-outline-check input[type=checkbox]:checked {
  background-color: var(--flomo-accent); border-color: var(--flomo-accent);
}
.fl-outline-check input[type=checkbox]:checked::after {
  content: ''; width: 4px; height: 8px; border: solid white; border-width: 0 2px 2px 0; transform: translateY(-1px) rotate(45deg);
}
@media (forced-colors: active) { .fl-outline-check input[type=checkbox] { appearance: auto; } }
.fl-outline-field { flex: 1; min-width: 0; position: relative; }
.fl-outline-row > .fl-outline-content { display: block; min-width: 0; flex: 1; }
.fl-outline-row:is([data-root=true],[data-kind=heading]) > .fl-outline-content { font-weight: 600; }
.fl-outline-row:is([data-kind=block],[data-kind=text]) > .fl-outline-content { font-weight: 400; }
.fl-outline-row[data-level="1"] > .fl-outline-content { font-size: 21px; line-height: 28px; }
.fl-outline-row[data-level="2"] > .fl-outline-content { font-size: 19px; line-height: 26px; }
.fl-outline-row[data-level="3"] > .fl-outline-content { font-size: 17px; }
.fl-outline-row .fl-outline-caption, .fl-root .fl-outline .fl-outline-field :is(textarea, .fl-outline-snippet) {
  display: block; width: 100%; min-height: var(--fl-row-height); max-height: none; border: 0; outline: none;
  resize: none; background: none; color: inherit; font: inherit; padding: 5px 6px; margin: 0;
  white-space: pre-wrap; overflow: hidden; overflow-wrap: anywhere; text-align: left;
}
.fl-root .fl-outline .fl-outline-field[data-preview=true] textarea {
  position: absolute; inset: 0; opacity: 0; height: 100% !important;
}
.fl-outline-preview { pointer-events: none; user-select: none; }
.fl-outline-field[data-preview=true] { cursor: text; }
.fl-outline-caption code { font: .9em var(--flomo-mono); background: var(--flomo-bg-sunken); padding: 1px 5px; border-radius: 4px; }
.fl-outline-block { padding: 1px 6px; white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: auto; }
.fl-root .fl-outline [data-kind=block] .fl-outline-field :is(textarea, .fl-outline-snippet) { font: 13px/22px var(--flomo-mono); }
.fl-outline-row[data-done=true] .fl-outline-caption, .fl-root .fl-outline [data-done=true] .fl-outline-field textarea {
  color: var(--flomo-text-soft); text-decoration: line-through;
}
.fl-outline-row > small, .fl-outline-row .fl-outline-count {
  flex: none; white-space: nowrap; height: 24px; line-height: 24px; margin: 5px; font-size: 12px;
  color: var(--flomo-text-soft); padding: 0 7px; border: 0; border-radius: 6px;
}
.fl-outline-row .fl-outline-count { color: var(--flomo-green); background: var(--flomo-green-soft); }
@media (max-width: 720px) {
  .fl-outline-body, .fl-outline-reader { --fl-step: 14px; --fl-row-size: 16px; }
  .fl-outline-row .fl-outline-grip { opacity: .65; }
  .fl-outline-row > small { display: none; }
}
.fl-outline-tools { padding-top: 8px; margin-top: 10px; border-top: 1px solid var(--flomo-border); }
.fl-diary-tools { font-size: 13px; color: var(--flomo-text-soft); margin: 0 0 12px; border-bottom: 1px solid var(--flomo-border); }
.fl-day-actions, .fl-day-check, .fl-day-date { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; min-width: 0; }
.fl-day-actions { padding: 5px 0; }
.fl-day-actions label { display: inline-flex; flex-direction: column; font-size: 12px; gap: 3px; }
.fl-day-actions .fl-day-date { display: inline-flex; flex-direction: row; gap: 6px; font-size: 13px; color: var(--flomo-text); }
.fl-day-divider { flex: 1; }
.fl-day-end { margin-left: auto; }
.fl-day-actions button, .fl-day-hit button {
  border: 0; background: none; font: inherit; color: inherit; cursor: pointer;
  padding: 6px 9px; border-radius: 6px; line-height: 1.5;
}
.fl-diary-tools > nav { padding: 0 0 9px; }
.fl-diary-tools > nav button[title] { font-size: 21px; line-height: 20px; width: 30px; }
.fl-day-actions input, .fl-day-actions select {
  border: 1px solid var(--flomo-border-strong); color: var(--flomo-text); background: var(--flomo-bg);
  width: auto; min-width: 0; max-width: 100%; padding: 5px; border-radius: 6px; font: inherit; min-height: 32px;
}
.fl-day-date input { border-color: transparent; font-weight: 600; padding-inline: 0; }
.fl-day-actions input[type=search] { flex: 1 1 120px; padding-inline: 9px; }
.fl-day-actions button:enabled:hover, .fl-day-hit button:hover, .fl-day-actions button[aria-expanded=true],
.fl-day-actions button[aria-pressed=true], .fl-editor-mode button[aria-pressed=true]:not(.fl-mode-switch *) {
  background: var(--flomo-green-soft); color: var(--flomo-green);
}
.fl-day-actions button:disabled { opacity: .45; cursor: default; }
.fl-day-actions .fl-day-primary, .fl-day-actions .fl-day-primary:enabled:hover {
  background: var(--flomo-accent); color: var(--flomo-on-accent);
}
.fl-day-panel { padding: 10px 12px; background: var(--flomo-bg-sunken); border-radius: 8px; margin-bottom: 10px; overflow-wrap: anywhere; }
.fl-day-panel strong, .fl-day-check { color: var(--flomo-text); }
.fl-day-check { gap: 8px; padding: 7px 3px; cursor: pointer; }
.fl-day-check input, .fl-outline-row input { accent-color: var(--flomo-green); }
.fl-day-check small, .fl-day-hit small { color: var(--flomo-text-soft); font-size: 12px; }
.fl-day-results { max-height: 34vh; overflow-y: auto; scrollbar-width: thin; }
.fl-day-hit { border-bottom: 1px solid var(--flomo-border); display: flex; align-items: center; }
.fl-day-hit button:first-child { flex: 1; min-width: 0; text-align: left; }
.fl-day-hit span { display: block; font-size: 14px; white-space: pre-wrap; color: var(--flomo-text); margin-top: 3px; }
.fl-root .fl-composer .fl-day-panel textarea, .fl-root .fl-memo-edit .fl-day-panel textarea {
  min-height: 125px; height: 23vh; max-height: 55vh; width: 100%; padding: 10px; font-size: 14px;
  line-height: 1.65; border-radius: 6px; resize: vertical; border: 1px solid var(--flomo-border-strong); background: var(--flomo-bg);
}
.fl-root[data-composing-full] { background: var(--flomo-bg); }
.fl-root[data-composing-full] .fl-sidebar,
.fl-root[data-composing-full] .fl-column > :not(.fl-composer) { display: none; }
.fl-root .fl-column .fl-composer[data-writing=true] {
  max-width: 960px; margin: auto; padding: 15px 0; box-shadow: none; border-color: transparent;
}
.fl-root .fl-composer[data-writing=true] .fl-md-workspace[data-preview=false] .fl-md-plain textarea { min-height: 70vh; max-height: 75vh; }
.fl-root .fl-composer[data-writing=true] .fl-outline-body { height: 70vh; max-height: 70vh; }
.fl-composer[data-writing=true] .fl-outline-toc { display: none; }
.fl-outline-images { display: flex; flex-wrap: wrap; gap: 8px; margin: 2px 6px 9px; }
.fl-outline-image { position: relative; max-width: min(100%, 300px); min-width: min(100%, 144px); overflow-wrap: anywhere; }
.fl-outline-image:has(.fl-image-size[data-sized=true]) { max-width: 100%; }
.fl-outline-image .fl-image-size { margin: 0; }
.fl-outline-image .fl-md-img { max-width: 100%; max-height: 210px; margin: 0; border-radius: 8px; }
.fl-outline-image > button, .fl-outline-image [role=status], .fl-outline .fl-outline-image > button:enabled:hover {
  padding: 5px 8px; border: 0; border-radius: 5px; font: 12px/1.4 var(--flomo-font);
  color: var(--flomo-green); background: var(--flomo-bg); box-shadow: 0 1px 6px #0002;
}
.fl-outline-image > button {
  position: absolute; right: 5px; bottom: 5px; opacity: 0; transition: opacity .12s; white-space: nowrap;
}
.fl-outline-image:hover > button, .fl-outline-image:focus-within > button { opacity: 1; }
.fl-outline-image:has([data-dragging=true]) > button { visibility: hidden; }
.fl-outline-image [role=status] { display: inline-block; }
@media (hover: none) { .fl-outline-image button { opacity: .94; } }
.fl-outline-row[data-lineage=true] { --fl-guide: color-mix(in srgb, var(--flomo-green) 42%, var(--flomo-border)); }
.fl-outline-row[data-lineage=true] > .fl-outline-dot { color: var(--flomo-green); }
.fl-outline-row[data-picked=true] { background: var(--flomo-green-soft); }
.fl-outline-row[data-match=current] { box-shadow: inset 0 0 0 1px var(--flomo-green); }
.fl-root .fl-outline .fl-outline-field .fl-outline-snippet {
  position: absolute; inset: 0; white-space: pre-wrap; color: transparent; pointer-events: none; user-select: none;
}
.fl-root .fl-outline .fl-outline-field textarea { position: relative; }
.fl-outline-snippet mark { background: #ffd65975; color: transparent; border-radius: 3px; }
.fl-outline-snippet mark[data-current=true] { background: #ffb020a8; }
.fl-outline-snippet mark[data-editable=false] { border-bottom: 1px dashed var(--flomo-text-soft); }
.fl-node-menu { background: var(--flomo-bg); padding: 6px; margin: 3px 2px 7px; border-radius: 7px; border: 1px solid var(--flomo-border); }
.fl-outline .fl-outline-delete { color: var(--flomo-danger); }
.fl-day-actions.fl-outline-links { color: var(--flomo-green); overflow-wrap: anywhere; }
.fl-find { margin-bottom: 6px; }
.fl-find input[type=text] { flex: 1 1 180px; padding-inline: 9px; }
.fl-find small[role=status] { flex-basis: 100%; overflow-wrap: anywhere; color: var(--flomo-text); }
.fl-find .fl-day-actions { gap: 3px; }
.fl-find input { min-height: 34px; }
.fl-day-results .fl-day-check { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; }
.fl-day-check small { max-width: 24ch; overflow-wrap: anywhere; }
.fl-diary-tools .fl-day-check:hover { background: var(--flomo-green-soft); border-radius: 5px; }
.fl-day-actions select[aria-label="汇总跳页"] { max-width: 175px; }
@media (max-width: 540px) {
  .fl-day-results .fl-day-check { grid-template-columns: auto minmax(0, 1fr); gap: 3px 8px; }
  .fl-day-check small { grid-column: 2; max-width: none; }
  .fl-find input[type=search], .fl-find input[type=text] { flex-basis: 100%; font-size: 16px; }
}
.fl-outline-grip[aria-expanded=true] { opacity: 1; }
@media (max-width: 720px) {
  .fl-day-divider { flex-basis: 100%; height: 0; }
  .fl-day-actions { gap: 3px; }
  .fl-day-actions button { padding: 6px; }
  .fl-day-panel { padding: 6px; }
  .fl-day-actions input[type=date] { max-width: 134px; }
  .fl-day-actions input[type=search] { font-size: 16px; }
}
@container (max-width: 640px) {
  .fl-outline-layout { flex-direction: column; gap: 5px; }
  .fl-outline-toc {
    width: 100%; max-width: none; flex-direction: row; border: 0;
    border-bottom: 1px solid var(--flomo-border); padding: 0 0 7px;
  }
  .fl-outline-toc button { max-width: 155px; }
  .fl-outline-toc small, .fl-outline-toc strong, .fl-outline-row > small { display: none; }
  .fl-outline-head button, .fl-outline-tools button { padding: 7px 5px; }
  .fl-outline-row .fl-outline-count { margin-inline: 2px; }
}

.fl-release-info { font-size: 13px; line-height: 1.6; color: var(--flomo-text-soft); margin-bottom: 16px; }
.fl-releases details {
  position: relative; margin: 0 0 12px 24px;
  border: 1px solid var(--flomo-border); border-radius: 12px; background: var(--flomo-bg);
}
.fl-releases details:not(:last-of-type)::before {
  content: ''; position: absolute; left: -20px; top: 26px; height: calc(100% + 14px);
  border-left: 1px solid var(--flomo-border-strong);
}
.fl-releases details::after {
  content: ''; position: absolute; left: -23px; top: 22px; width: 7px; height: 7px;
  background: var(--flomo-text-faint); border-radius: 50%;
}
.fl-releases details[data-latest=true]::after {
  background: var(--flomo-green); box-shadow: 0 0 0 4px var(--flomo-green-soft);
}
.fl-releases details[open] { border-color: var(--flomo-border-strong); }
.fl-releases summary {
  display: flex; align-items: center; gap: 6px 10px; padding: 14px 18px;
  flex-wrap: wrap; list-style: none; cursor: pointer; border-radius: inherit;
}
.fl-releases summary::-webkit-details-marker { display: none; }
.fl-releases summary:hover { background: var(--flomo-hover); }
.fl-releases time { font-size: 16px; font-weight: 600; line-height: 23px; font-variant-numeric: tabular-nums; }
.fl-releases summary svg { color: var(--flomo-text-soft); }
.fl-releases details[open] summary svg { transform: rotate(180deg); }
.fl-release-count { margin-left: auto; font-size: 12px; color: var(--flomo-text-soft); }
.fl-release-preview {
  flex: 1 0 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--flomo-text-soft); font-size: 13px; line-height: 1.65;
}
.fl-releases details[open] .fl-release-preview { display: none; }
.fl-releases ul { list-style: none; margin: 0 18px; padding: 13px 0 16px; border-top: 1px solid var(--flomo-border); }
.fl-releases li { display: flex; align-items: flex-start; gap: 10px; font-size: 14px; line-height: 1.75; overflow-wrap: anywhere; }
.fl-releases li + li { margin-top: 10px; }
.fl-release-current, .fl-release-kind {
  flex: none; border-radius: 5px; padding: 1px 7px; font-size: 12px; line-height: 20px;
  background: var(--flomo-green-soft); color: var(--flomo-good-text);
}
.fl-release-kind { margin-top: 1px; }
.fl-release-kind[data-kind="优化"] { background: var(--flomo-blue-soft); color: var(--flomo-info-text); }
.fl-release-kind[data-kind="修复"] { background: var(--flomo-warm-soft); color: var(--flomo-warm-text); }
@media (max-width: 540px) {
  .fl-releases details { margin-left: 0; }
  .fl-releases details::before, .fl-releases details::after { display: none; }
  .fl-releases summary { padding: 12px; gap: 6px; }
  .fl-releases ul { margin-inline: 12px; }
  .fl-releases time { font-size: 15px; }
  .fl-releases li { gap: 8px; }
}

.fl-drafts .fl-notice { flex-wrap: wrap; gap: 4px 12px; }
.fl-draft-summary, .fl-draft-card header, .fl-draft-card footer {
  display: flex; align-items: center; gap: 8px; color: var(--flomo-text-soft); font-size: 13px;
}
.fl-draft-summary { justify-content: space-between; margin-bottom: 16px; line-height: 1.6; }
.fl-draft-summary strong { flex: none; font-variant-numeric: tabular-nums; color: var(--flomo-green); }
.fl-draft-card {
  padding: 14px 16px; margin-bottom: 12px; border: 1px solid var(--flomo-border-strong);
  border-radius: 12px; background: var(--flomo-bg);
}
.fl-draft-card .fl-memo-body { margin-block: 10px 14px; max-height: 40vh; overflow: auto; }
.fl-draft-card footer { flex-wrap: wrap; justify-content: flex-end; }
.fl-draft-card footer > :first-child { margin-right: auto; }
.fl-draft-card footer .fl-button, .fl-button.fl-save-draft { padding: 6px 10px; }
.fl-draft-link {
  flex: none; padding: 6px 0; background: none; border: 0; color: var(--flomo-green);
  font: inherit; font-size: 13px; cursor: pointer;
}
.fl-draft-link:hover { text-decoration: underline; }

.fl-draft-status {
  color: var(--flomo-text-soft);
  font-size: 12px;
  line-height: 1.5;
}

.fl-composer-bar, .fl-memo-edit-bar, .fl-composer-side {
  flex-wrap: wrap;
  row-gap: 6px;
}
.fl-composer-side { margin-left: auto; }
.fl-composer-tools { max-width: 100%; flex-wrap: wrap; }
.fl-composer-tools .fl-indent { padding: 0; }

@media (max-width: 720px), (pointer: coarse) {
  /* One row that scrolls sideways, the way a phone toolbar does. This was a
     ten-column grid, which put the eleventh tool on a second line and took
     that height from the text above the keyboard. Tools keep a fixed box so
     the row has something steady to scroll, and the next one peeks in at the
     edge to say so. */
  .fl-composer-bar .fl-composer-tools, .fl-memo-edit-bar .fl-composer-tools {
    width: 100%;
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .fl-composer-tools::-webkit-scrollbar { display: none; }
  .fl-composer-tools .fl-tool-divider { display: none; }
  .fl-composer-tools .fl-tool { flex: none; width: 36px; height: 38px; padding: 0; justify-content: center; }
  .fl-composer-tools .fl-tool svg { width: 17px; height: 17px; }
  .fl-composer-bar .fl-composer-side { width: 100%; justify-content: flex-end; }
  .fl-composer-side .fl-draft-status, .fl-memo-edit-bar .fl-draft-status { margin-right: auto; }
  /* Below 16px iOS zooms the page on focus, so a smaller reading size is
     not followed into the fields on a phone. */
  .fl-composer textarea, .fl-memo-edit textarea { font-size: max(16px, var(--flomo-size)); }
}

/* ── empty / states ──────────────────────────────────────────────────── */

.fl-empty {
  padding: 64px 0;
  text-align: center;
  color: var(--flomo-text-faint);
  font-size: 14px;
  line-height: 2;
}

.fl-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  margin-bottom: 16px;
  border: 1px solid var(--flomo-border);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg);
  font-size: 12.5px;
  color: var(--flomo-text-soft);
}

.fl-notice-error { background: var(--flomo-danger-soft); color: var(--flomo-danger); }

/* A notice's buttons live in their own cluster so several can sit on one side. */
.fl-notice-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

a.fl-button {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
}

/* ── unlock gate ─────────────────────────────────────────────────────── */

.fl-gate {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 100%;
  padding: 40px 20px;
  background: var(--flomo-bg);
}

.fl-gate-card { width: 100%; max-width: 360px; }

.fl-gate-brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-bottom: 28px;
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0.5px;
  color: var(--flomo-text);
}

.fl-gate-title { margin: 0 0 6px; font-size: 15px; font-weight: 600; text-align: center; }

.fl-gate-sub {
  margin: 0 0 20px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--flomo-text-soft);
  text-align: center;
}

.fl-field { display: block; margin-bottom: 12px; }

.fl-field-label {
  display: block;
  margin-bottom: 5px;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
}

.fl-input {
  width: 100%;
  padding: 9px 12px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  font: inherit;
  font-size: 14px;
  color: inherit;
  background: var(--flomo-bg);
  outline: 0;
}

.fl-input:focus { border-color: var(--flomo-green); }

.fl-gate-error {
  margin-bottom: 12px;
  padding: 8px 11px;
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-danger-soft);
  color: var(--flomo-danger);
  font-size: 12.5px;
  line-height: 1.6;
}

.fl-gate-remember {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 2px 0 12px;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
  cursor: pointer;
  user-select: none;
}

.fl-gate-remember input {
  accent-color: var(--flomo-green);
  margin: 0;
}

.fl-gate-submit { width: 100%; padding: 10px; font-size: 14px; }

.fl-gate-switch {
  display: block;
  width: 100%;
  margin-top: 14px;
  border: 0;
  background: transparent;
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  text-align: center;
}

.fl-gate-switch:hover { color: var(--flomo-green); }

/* The live password checklist: quiet by default, green once satisfied. */
.fl-gate-rules {
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--flomo-text-soft);
}

.fl-gate-rules li[data-ok='true'] { color: var(--flomo-green); }

/* A destructive explanation, not an error: the user has not done anything wrong yet. */
.fl-gate-warning {
  margin-bottom: 12px;
  padding: 9px 11px;
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-warn-box);
  color: var(--flomo-warn-strong);
  font-size: 12.5px;
  line-height: 1.65;
}

.fl-gate-submit-danger {
  border-color: transparent;
  background: var(--flomo-danger-fill);
  color: var(--flomo-on-accent);
}

.fl-gate-submit-danger:hover:not(:disabled) { background: var(--flomo-danger-fill-hover); }

/* The "this browser only" escape hatches: separated so they never read as part
   of the normal way in. */
.fl-gate-local {
  margin-top: 20px;
  padding-top: 14px;
  border-top: 1px solid var(--flomo-border);
}

.fl-gate-local-title {
  margin: 0 0 4px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--flomo-text);
}



.fl-recovery {
  margin-top: 18px;
  padding: 14px;
  border: 1px solid var(--flomo-green);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-green-soft);
}

.fl-recovery-title { font-size: 13px; font-weight: 600; margin-bottom: 6px; color: var(--flomo-green); }

.fl-recovery-text {
  font-family: var(--flomo-mono);
  font-size: 11.5px;
  line-height: 1.6;
  word-break: break-all;
  padding: 8px;
  border-radius: 5px;
  background: var(--flomo-bg);
  user-select: all;
}

.fl-recovery-hint { margin-top: 8px; font-size: 12px; line-height: 1.65; color: var(--flomo-text-soft); }

.fl-import-report {
  margin: 10px 0 0;
  padding: 9px 11px;
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-green-soft);
  color: var(--flomo-text);
  font-family: var(--flomo-mono);
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* ── random walk & review ────────────────────────────────────────────── */

.fl-card-lg {
  padding: 22px;
  border: 1px solid var(--flomo-border);
  border-radius: var(--flomo-radius);
}

.fl-card-lg .fl-memo-body { font-size: calc(var(--flomo-size) + 1px); }
.fl-cos, .fl-media-move {
  margin-top: 16px; padding: 14px 0; border: 0; border-top: 1px solid var(--flomo-border);
  overflow-wrap: anywhere; background: transparent;
}
.fl-cos h3, .fl-media-move h3 { font-size: 15px; margin: 0 0 8px; color: var(--flomo-text); }
.fl-cos .fl-field { margin: 10px 0 0; min-width: 0; }
.fl-cos .fl-input { width: 100%; min-width: 0; }
.fl-cos-fields { display: grid; gap: 0 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); }
.fl-cos-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.fl-cos code { color: var(--flomo-text); }
.fl-cos-fee { border-left: 2px solid var(--flomo-green); padding-left: 12px; margin: 12px 0; }
.fl-cos-fee input { max-width: 8em; padding: 4px 6px; margin-right: 6px; }
@media (max-width: 720px) {
  .fl-cos .fl-input, .fl-cos-fee input { font-size: 16px; }
  .fl-cos-actions .fl-button { min-height: 40px; }
}

.fl-review-note { margin-bottom: 18px; font-size: 13px; color: var(--flomo-text-soft); }

/* ── TODO checklist ──────────────────────────────────────────────────── */
/* Modelled on Google Tasks: quick-add row on top, round checkboxes that fill
   green when ticked, done work sunk into a collapsible group at the bottom. */

.fl-todo { display: flex; flex-direction: column; }

/* The Things-style head: a big 「今天 ★」 title, a quiet greeting line, and a
   round add button that drops the caret into the composer below. */
.fl-todo-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 2px 6px 14px;
}

.fl-todo-head h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.2px;
}

.fl-todo-head-star {
  color: #f5a623;
  font-size: 17px;
  margin-left: 4px;
  vertical-align: 2px;
}

.fl-todo-head p {
  margin: 5px 0 0;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
}

.fl-todo-head-add {
  flex: none;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 50%;
  background: var(--flomo-input-bg);
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 19px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease;
}

.fl-todo-head-add:hover {
  background: var(--flomo-accent);
  color: var(--flomo-on-accent);
  transform: scale(1.05);
}

@media (max-width: 560px) {
  .fl-todo-quick { padding-left: 2px; }
  .fl-todo-compose-detail { margin-left: 2px; }
}

/* Time sections, derived from the due field the way the quadrant grid is. */
.fl-todo-section { margin-top: 16px; }

.fl-todo-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--flomo-text-soft);
}

.fl-todo-section-dot {
  width: 10px;
  height: 10px;
  border-radius: 3px;
}

.fl-todo-section-dot[data-tone="overdue"] { background: var(--flomo-danger); }
.fl-todo-section-dot[data-tone="today"] { background: var(--flomo-green); }
.fl-todo-section-dot[data-tone="upcoming"] { background: var(--flomo-warn-text); }
.fl-todo-section-dot[data-tone="someday"] { background: var(--flomo-text-faint); }

.fl-todo-section-count {
  color: var(--flomo-text-faint);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.fl-todo-empty {
  padding: 22px 4px;
  font-size: 13.5px;
  color: var(--flomo-text-faint);
}

/* The composer sits at the top, before the sections — write first, file
   second. The gradient plus is the one loud element on purpose. */
/* composer:Things 式一行新建——无边框的安静一行,聚焦/输入时才见边界。 */
.fl-todo-add {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 2px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: var(--flomo-radius);
  background: transparent;
}

.fl-todo-add:focus-within {
  border-color: var(--flomo-border);
  background: var(--flomo-bg);
  box-shadow: 0 3px 12px rgba(0, 0, 0, 0.05);
}

.fl-todo-add-icon {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--flomo-accent), var(--flomo-accent-hover));
  color: var(--flomo-on-accent);
  font-size: 15px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 6px rgba(24, 160, 88, 0.35);
}

.fl-todo-add input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 14.5px;
  color: var(--flomo-text);
  padding: 6px 0;
  outline: none;
}

.fl-todo-add input::placeholder { color: var(--flomo-text-faint); }

/* The ✨ AI 拆分 toggle, the 详情 toggle's louder sibling: green-tinted to
   mark it as the smart entry, quiet otherwise. */
.fl-todo-ai-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--flomo-green-soft);
  background: var(--flomo-green-soft);
  color: var(--flomo-green);
  font: inherit;
  font-size: 12.5px;
  padding: 5px 12px;
  border-radius: 999px;
  cursor: pointer;
  margin-right: 6px;
}

.fl-todo-ai-toggle:hover { border-color: var(--flomo-green); }

/* AI 拆分对话框:遮罩 + 居中卡片,上半是纪要输入,下半是可勾选可编辑的
   任务草稿清单——「创建」之前一切都是草稿。 */
.fl-todo-ai-mask {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  padding: 20px;
  background: var(--flomo-scrim-strong);
}

.fl-todo-ai {
  width: min(760px, 94vw);
  max-height: 86vh;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--flomo-bg);
  border-radius: 14px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.25);
  padding: 18px 20px;
}

.fl-todo-ai h3 { font-size: 16px; font-weight: 600; }

.fl-todo-ai-text {
  width: 100%;
  min-height: 170px;
  resize: vertical;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg);
  color: var(--flomo-text);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.6;
  padding: 10px 12px;
  outline: 0;
}

.fl-todo-ai-text:focus {
  border-color: var(--flomo-green);
  box-shadow: 0 0 0 3px var(--flomo-green-soft);
}

.fl-todo-ai-group { display: flex; flex-direction: column; gap: 6px; }
.fl-todo-ai-group + .fl-todo-ai-group { margin-top: 4px; }

.fl-todo-ai-review {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fl-todo-ai-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--flomo-border);
  border-radius: 10px;
}

.fl-todo-ai-row-sub { margin-left: 28px; border-style: dashed; }

.fl-todo-ai-row input[type="text"] {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  font: inherit;
  font-size: 13.5px;
  color: var(--flomo-text);
}

.fl-todo-ai-row input[type="checkbox"] { flex: none; accent-color: var(--flomo-green); }

.fl-todo-ai-row select,
.fl-todo-ai-row input[type="date"] {
  flex: none;
  font: inherit;
  font-size: 12.5px;
  color: var(--flomo-text);
  border: 1px solid var(--flomo-border-strong);
  border-radius: 6px;
  background: var(--flomo-input-bg);
  padding: 3px 6px;
  outline: 0;
}

.fl-todo-ai-notes {
  margin-left: 40px;
  font-size: 12px;
  color: var(--flomo-text-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fl-todo-ai-setup {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
}

.fl-todo-ai-setup-btn {
  border: 1px solid var(--flomo-border-strong);
  background: var(--flomo-bg);
  color: var(--flomo-text);
  font: inherit;
  font-size: 12.5px;
  padding: 4px 12px;
  border-radius: 999px;
  cursor: pointer;
}

.fl-todo-ai-setup-btn:hover { border-color: var(--flomo-green); color: var(--flomo-green); }

.fl-todo-ai-error {
  font-size: 12.5px;
  color: var(--flomo-danger);
  white-space: pre-wrap;
}

.fl-todo-ai-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.fl-todo-ai-note {
  margin-right: auto;
  font-size: 11.5px;
  color: var(--flomo-text-faint);
}

.fl-todo-ai-ghost {
  border: 1px solid var(--flomo-border-strong);
  background: var(--flomo-bg);
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 13px;
  padding: 7px 16px;
  border-radius: 999px;
  cursor: pointer;
}

.fl-todo-ai-ghost:hover { color: var(--flomo-text); }
.fl-todo-ai-ghost:disabled { opacity: 0.5; cursor: default; }

.fl-todo-ai-run {
  border: 0;
  background: var(--flomo-accent);
  color: var(--flomo-on-accent);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  padding: 8px 20px;
  border-radius: 999px;
  cursor: pointer;
}

.fl-todo-ai-run:hover:not(:disabled) { filter: brightness(1.05); }
.fl-todo-ai-run:disabled { opacity: 0.5; cursor: default; }

/* The 详情 toggle at the input row's end: quiet until opened, then green. */
.fl-todo-detail-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--flomo-text-soft);
  padding: 3px 10px;
  border-radius: 999px;
  cursor: pointer;
}

.fl-todo-detail-toggle:hover { background: var(--flomo-hover); color: var(--flomo-text); }

.fl-todo-detail-toggle[aria-expanded="true"] {
  background: var(--flomo-green-soft);
  color: var(--flomo-green);
  font-weight: 600;
}

.fl-todo-detail-caret { font-size: 10px; line-height: 1; }

.fl-todo-quick {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding: 0 2px 0 54px;
}

.fl-todo-quick-set { display: inline-flex; gap: 6px; }

.fl-todo-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.fl-todo-quick-sep {
  align-self: center;
  width: 1px;
  height: 16px;
  background: var(--flomo-border-strong);
  margin: 0 2px;
}

.fl-todo-quick button {
  border: 1px solid var(--flomo-border-strong);
  border-radius: 999px;
  background: transparent;
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 12px;
  padding: 3px 12px;
  cursor: pointer;
}

.fl-todo-quick button:hover {
  border-color: var(--flomo-green);
  color: var(--flomo-green);
  background: var(--flomo-green-soft);
}

.fl-todo-quick button[data-active="true"] {
  border-color: var(--flomo-green);
  color: var(--flomo-green);
  background: var(--flomo-green-soft);
  font-weight: 600;
}

/* Priority chips carry the heat dot, and light in their own colour when picked
   — red for P1, amber for P2, blue for P3 — instead of the green every other
   chip shares. */
.fl-todo-quick .fl-todo-chip-p::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.fl-todo-quick .fl-todo-chip-p[data-p="P1"][data-active="true"] {
  border-color: rgba(208, 48, 80, 0.45);
  color: var(--flomo-danger);
  background: rgba(208, 48, 80, 0.1);
}

.fl-todo-quick .fl-todo-chip-p[data-p="P2"][data-active="true"] {
  border-color: rgba(176, 106, 0, 0.45);
  color: var(--flomo-warn-text);
  background: var(--flomo-warn-soft);
}

.fl-todo-quick .fl-todo-chip-p[data-p="P3"][data-active="true"] {
  border-color: var(--flomo-blue);
  color: var(--flomo-blue-strong);
  background: var(--flomo-blue-soft);
}

.fl-todo-compose-hint {
  font-size: 11.5px;
  color: var(--flomo-text-faint);
}

/* The draft's detail editor, expanded in place under the chips — the same
   fields a task's own detail card edits, bound to the task about to be born. */
.fl-todo-compose-detail {
  margin: 8px 2px 0 54px;
  border: 1px solid var(--flomo-border);
  border-radius: var(--flomo-radius);
  background: var(--flomo-bg);
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.05);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fl-todo-compose-fields {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  align-items: center;
}

.fl-todo-compose-field {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--flomo-text-soft);
}

.fl-todo-list {
  list-style: none;
  margin: 0;
  padding: 2px;
  display: flex;
  flex-direction: column;
  background: var(--flomo-bg);
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}

/* A task row now carries optional detail and subtasks, so the <li> is a
   column and the visible line is a row of its own. Rows separate by air, not
   by hairlines — the Things way — with hover giving the only grouping cue. */
.fl-todo-item {
  display: block;
  padding: 3px;
  border-radius: var(--flomo-radius-sm);
}

.fl-todo-item + .fl-todo-item { margin-top: 2px; }

.fl-todo-line {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--flomo-radius-sm);
}

.fl-todo-line:hover { background: var(--flomo-hover); }

/* The title column: everything that hangs under the title — the description
   preview and the priority dot — lives in this quiet second row. */
.fl-todo-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.fl-todo-sub {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
}

.fl-todo-pri-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.fl-todo-pri-dot[data-p="P1"] { background: var(--flomo-danger); }
.fl-todo-pri-dot[data-p="P2"] { background: #e8a23d; }
.fl-todo-pri-dot[data-p="P3"] { background: var(--flomo-blue); }

.fl-todo-sub-note {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* The round tick box: an outlined circle while open, the vault green filled
   with a white check once done — the one bit of colour on the panel. */
.fl-todo-check {
  flex: none;
  width: 21px;
  height: 21px;
  margin-top: 1px;
  border: 1.5px solid var(--flomo-border-strong);
  border-radius: 50%;
  background: transparent;
  font-size: 12px;
  line-height: 1;
  color: #fff;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: border-color 0.18s ease, background 0.18s ease, transform 0.18s ease;
}

.fl-todo-check:hover { border-color: var(--flomo-green); }
.fl-todo-check:active { transform: scale(0.88); }

.fl-todo-check[data-done="true"] {
  background: var(--flomo-green);
  border-color: var(--flomo-green);
}

.fl-todo-text {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 14.5px;
  line-height: 1.45;
  color: var(--flomo-text);
  text-align: left;
  cursor: text;
  padding: 0;
  overflow-wrap: anywhere;
}

.fl-todo-edit {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--flomo-green);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg);
  font: inherit;
  font-size: 14.5px;
  color: var(--flomo-text);
  padding: 4px 8px;
  outline: none;
}

.fl-todo-remove {
  flex: none;
  border: 0;
  background: transparent;
  font-size: 15px;
  line-height: 1;
  color: var(--flomo-text-faint);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: var(--flomo-radius-sm);
  opacity: 0;
}

.fl-todo-item:hover .fl-todo-remove,
.fl-todo-remove:focus-visible { opacity: 1; }

.fl-todo-remove:hover { color: var(--flomo-danger); background: var(--flomo-hover); }

/* 删除的两段确认：第一次点击只武装状态，按钮换成红色问句。 */
.fl-todo-remove[data-confirm="true"] {
  width: auto;
  padding: 3px 8px;
  color: var(--flomo-danger);
  background: rgba(208, 48, 80, 0.1);
  opacity: 1;
}

.fl-todo-remove-confirm:hover { color: var(--flomo-danger); background: rgba(208, 48, 80, 0.18); }

/* Subtask progress under a parent's line: a count and a hairline track, quiet
   unless the number moves. Indented to the title's left edge. */
.fl-todo-subprogress {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 0 4px 66px;
  font-size: 12px;
  color: var(--flomo-text-soft);
  font-variant-numeric: tabular-nums;
}

.fl-todo-subprogress-track {
  width: 110px;
  max-width: 40%;
  height: 4px;
  border-radius: 999px;
  background: var(--flomo-input-bg);
  overflow: hidden;
}

.fl-todo-subprogress-track i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--flomo-green);
}

/* 键盘选中态：一行淡绿，和焦点格同一族颜色。 */
.fl-todo-item[data-selected="true"] > .fl-todo-line,
.fl-quad-item[data-selected="true"] > .fl-todo-line {
  background: var(--flomo-green-soft);
}

/* 拖拽落点:悬停行分上缘/中段/下缘三带 — 上缘落它前面、下缘落它后面(排序,
   绿色插入线),中段变它的子任务(绿环 + 徽标);会成环或落到已完成行上的
   落点红晕拒绝。徽标与插入线都要定位锚点,行挂 relative。 */
.fl-todo-item { position: relative; }

.fl-todo-item[data-dragging="true"] > .fl-todo-line {
  opacity: 0.4;
  outline: 1px dashed var(--flomo-border-strong);
  outline-offset: -1px;
}

.fl-todo-item[data-drop-child="true"] > .fl-todo-line {
  background: var(--flomo-green-soft);
  outline: 2px solid var(--flomo-green);
  outline-offset: -2px;
  box-shadow: 0 4px 14px rgba(24, 160, 88, 0.18);
}

.fl-todo-item[data-drop-child="true"] > .fl-todo-line::after {
  content: '松开设为子任务';
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  line-height: 1;
  padding: 4px 9px;
  border-radius: 999px;
  background: var(--flomo-accent);
  color: var(--flomo-on-accent);
  white-space: nowrap;
  pointer-events: none;
}

/* 排序落点:行上/下缘的一条绿线,落在列表缝隙的视觉位置。 */
.fl-todo-item[data-drop-before="true"]::before,
.fl-todo-item[data-drop-after="true"]::after {
  content: '';
  position: absolute;
  left: 2px;
  right: 2px;
  height: 2px;
  border-radius: 999px;
  background: var(--flomo-green);
  box-shadow: 0 0 0 3px rgba(24, 160, 88, 0.15);
  pointer-events: none;
}

.fl-todo-item[data-drop-before="true"]::before { top: -1px; }
.fl-todo-item[data-drop-after="true"]::after { bottom: -1px; }

.fl-todo-item[data-drop-deny="true"] > .fl-todo-line {
  background: rgba(239, 68, 68, 0.07);
  outline: 2px dashed rgba(239, 68, 68, 0.45);
  outline-offset: -2px;
  cursor: not-allowed;
}

.fl-todo-hints {
  margin-top: 12px;
  font-size: 11.5px;
  color: var(--flomo-text-faint);
  line-height: 1.6;
  user-select: none;
}

/* Done rows keep their place in the completed group: dimmed, struck through,
   and with the delete affordance one hover away like the open rows. */
.fl-todo-item[data-done="true"] .fl-todo-text {
  color: var(--flomo-text-faint);
  text-decoration: line-through;
  transition: color 0.2s ease;
}

.fl-todo-done { margin-top: 14px; }

.fl-todo-done-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 2px;
}

.fl-todo-done-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
  cursor: pointer;
  padding: 2px 0;
}

.fl-todo-done-toggle:hover { color: var(--flomo-text); }

.fl-todo-done-caret { font-size: 10px; line-height: 1; }

/* Completed days: a quiet date header per bucket; the older days sit behind a
   collapsed archive instead of leaving the list. */
.fl-todo-done-day { margin-top: 10px; }

.fl-todo-done-day:first-of-type { margin-top: 4px; }

.fl-todo-done-day-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 2px 4px;
  font-size: 11.5px;
  color: var(--flomo-text-faint);
}

.fl-todo-done-day-count { font-variant-numeric: tabular-nums; }

.fl-todo-done-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.fl-todo-archive-link {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: var(--flomo-blue);
  cursor: pointer;
  padding: 2px 0;
}

.fl-todo-archive-link:hover { color: var(--flomo-blue-strong); }

/* The archive page: a month-first index over everything past the three-day
   window, with a search over task text and subtasks. */
.fl-archive { padding-top: 2px; }

.fl-archive-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 2px 8px;
}

.fl-archive-back {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: var(--flomo-blue);
  cursor: pointer;
  padding: 2px 0;
}

.fl-archive-back:hover { color: var(--flomo-blue-strong); }

.fl-archive-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--flomo-text);
}

.fl-archive-count {
  margin-left: auto;
  font-size: 12px;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

.fl-archive-search {
  width: 100%;
  box-sizing: border-box;
  margin: 0 0 10px;
  padding: 8px 10px;
  border: 1px solid var(--flomo-border);
  border-radius: 8px;
  background: var(--flomo-input-bg);
  font: inherit;
  font-size: 13px;
  color: var(--flomo-text);
}

.fl-archive-search:focus {
  outline: none;
  border-color: var(--flomo-green);
}

.fl-archive-month { margin-top: 4px; }

.fl-archive-month-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: 0;
  border-top: 1px solid var(--flomo-border);
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
  cursor: pointer;
  padding: 8px 2px;
}

.fl-archive-month:first-of-type .fl-archive-month-head { border-top: 0; }

.fl-archive-month-head:hover { color: var(--flomo-text); }

.fl-archive-month-count {
  margin-left: auto;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

.fl-archive .fl-todo-done-day { margin-top: 8px; }

.fl-todo-clear {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: var(--flomo-blue);
  cursor: pointer;
  padding: 2px 0;
}

.fl-todo-clear:hover { color: var(--flomo-blue-strong); }
/* ── todo tree, detail card, quadrant grid ─────────────────────────────── */

/* The expand caret occupies its own column so childless tasks align with
   parents; a button only when there is something to expand. */
.fl-todo-caret {
  flex: none;
  width: 16px;
  margin-top: 3px;
  border: 0;
  background: transparent;
  font-size: 11px;
  line-height: 1;
  color: var(--flomo-text-faint);
  cursor: pointer;
  padding: 2px;
  text-align: center;
}

button.fl-todo-caret:hover { color: var(--flomo-text); }

.fl-todo-children {
  list-style: none;
  margin: 0 0 0 14px;
  padding: 0 0 0 24px;
  /* A quiet vertical rail shows the nesting without a background shift. */
  border-left: 1px solid var(--flomo-border);
}

.fl-todo-priority {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  padding: 3px 8px 3px 7px;
  border-radius: 999px;
}

.fl-todo-priority::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.fl-todo-priority[data-priority="P1"] { color: var(--flomo-danger); background: rgba(208, 48, 80, 0.12); }
.fl-todo-priority[data-priority="P2"] { color: var(--flomo-warn-text); background: var(--flomo-warn-soft); }
.fl-todo-priority[data-priority="P3"] { color: var(--flomo-blue-strong); background: var(--flomo-blue-soft); }

/* The due badge, Things way: plain text, not a pill — urgent days speak in
   colour, future days stay quiet grey. */
.fl-todo-due {
  flex: none;
  margin-top: 2px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  color: var(--flomo-text-soft);
  font-variant-numeric: tabular-nums;
}

.fl-todo-due[data-state="today"] { color: var(--flomo-danger); font-weight: 600; }
.fl-todo-due[data-state="overdue"] { color: var(--flomo-danger); font-weight: 600; }
.fl-todo-due[data-state="near"] { color: var(--flomo-warn-text); font-weight: 600; }

.fl-todo-item[data-done="true"] .fl-todo-due { display: none; }

.fl-todo-actions {
  flex: none;
  display: flex;
  gap: 2px;
  margin-top: 1px;
  opacity: 0;
  transition: opacity 0.1s ease;
}

.fl-todo-item:hover .fl-todo-actions,
.fl-quad-item:hover .fl-todo-actions,
.fl-todo-actions:focus-within { opacity: 1; }

.fl-todo-act {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--flomo-text-soft);
  padding: 3px 6px;
  border-radius: 4px;
  cursor: pointer;
}

.fl-todo-act:hover { background: var(--flomo-hover); color: var(--flomo-text); }
.fl-todo-act[aria-pressed="true"] { color: var(--flomo-green); }

/* The detail card sits inside the row, indented to the title's left edge. */
/* 详情区:Things 化——不再是一张浮卡,而是行下方无边框的内联浅灰区域,
   缩进与标题对齐;描述区因此可以放得更高更宽。 */
.fl-todo-detail {
  margin: 2px 10px 8px 66px;
  padding: 12px 14px;
  border: 0;
  border-radius: var(--flomo-radius);
  background: var(--flomo-bg-sunken);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fl-todo-detail-fields {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  align-items: center;
}

.fl-todo-field {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fl-todo-field-label {
  font-size: 12px;
  color: var(--flomo-text-soft);
  letter-spacing: 0.2px;
}

/* 优先级分段胶囊:无/P1/P2/P3 一排点选即存,替代旧的裸下拉;选中色沿用
   快捷胶囊的热度 — P1 红、P2 琥珀、P3 蓝。 */
.fl-todo-pri-set {
  display: inline-flex;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 999px;
  background: var(--flomo-bg);
  overflow: hidden;
}

.fl-todo-pri-opt {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
  padding: 4px 13px;
  cursor: pointer;
}

.fl-todo-pri-opt + .fl-todo-pri-opt { border-left: 1px solid var(--flomo-border); }

.fl-todo-pri-opt:hover { background: var(--flomo-hover); color: var(--flomo-text); }

.fl-todo-pri-opt[data-active="true"] {
  background: var(--flomo-green-soft);
  color: var(--flomo-green);
  font-weight: 600;
}

.fl-todo-pri-opt[data-p="P1"][data-active="true"] {
  background: rgba(208, 48, 80, 0.1);
  color: var(--flomo-danger);
}

.fl-todo-pri-opt[data-p="P2"][data-active="true"] {
  background: var(--flomo-warn-soft);
  color: var(--flomo-warn-text);
}

.fl-todo-pri-opt[data-p="P3"][data-active="true"] {
  background: var(--flomo-blue-soft);
  color: var(--flomo-blue-strong);
}

/* 期望结束:填充式圆角输入,聚焦时转白底绿边。 */
.fl-todo-detail-fields input[type="date"],
.fl-todo-compose-fields input[type="date"] {
  font: inherit;
  font-size: 13px;
  color: var(--flomo-text);
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--flomo-input-bg);
  padding: 5px 12px;
  outline: 0;
}

.fl-todo-detail-fields input[type="date"]:focus,
.fl-todo-compose-fields input[type="date"]:focus {
  background: var(--flomo-bg);
  border-color: var(--flomo-green);
}

.fl-todo-notes { display: flex; flex-direction: column; gap: 4px; }

.fl-todo-notes-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.fl-todo-notes-toggle {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--flomo-blue-strong);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
}

.fl-todo-notes-toggle:hover { background: var(--flomo-hover); }

/* 描述输入区:高度跟随内容自动增长(AutoTextarea 负责),起点就有约六行,
   行高放宽让 markdown 草稿读得下去;聚焦时绿边加柔和外圈。 */
.fl-todo-notes-input {
  width: 100%;
  resize: none;
  overflow: hidden;
  min-height: 140px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--flomo-text);
  background: var(--flomo-bg);
  padding: 9px 11px;
  outline: 0;
}

.fl-todo-notes-input::placeholder { color: var(--flomo-text-faint); }

.fl-todo-notes-input:focus {
  border-color: var(--flomo-green);
  background: var(--flomo-bg);
  box-shadow: 0 0 0 3px var(--flomo-green-soft);
}

/* The rendered description reuses the memo body's classes at a smaller size.
   White on the sunken detail area, so it reads as the "paper" being written. */
.fl-todo-notes-body {
  font-size: 13.5px;
  line-height: 1.7;
  border: 1px solid var(--flomo-border);
  border-radius: var(--flomo-radius-sm);
  padding: 10px 12px;
  background: var(--flomo-bg);
}

.fl-todo-notes-empty { color: var(--flomo-text-faint); font-size: 13px; }

.fl-todo-subadd {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 999px;
  background: var(--flomo-bg);
  transition: border-color 0.12s ease;
}

.fl-todo-subadd:focus-within { border-color: var(--flomo-green); }

.fl-todo-subadd input {
  flex: 1;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13.5px;
  color: var(--flomo-text);
  outline: 0;
  padding: 0;
}

.fl-todo-subadd input::placeholder { color: var(--flomo-text-faint); }

/* 行级快捷子任务输入:悬停行的「子任务」入口展开的胶囊输入,回车连续
   添加,Esc 或空白失焦关闭——不必先打开详情卡。 */
.fl-todo-subquick {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 10px 8px 66px;
  padding: 7px 12px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 999px;
  background: var(--flomo-bg);
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.fl-todo-subquick:focus-within {
  border-color: var(--flomo-green);
  box-shadow: 0 0 0 3px var(--flomo-green-soft);
}

.fl-todo-subquick .fl-todo-add-icon { width: 22px; height: 22px; font-size: 12px; }

.fl-todo-subquick input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13.5px;
  color: var(--flomo-text);
  outline: 0;
  padding: 0;
}

.fl-todo-subquick input::placeholder { color: var(--flomo-text-faint); }

/* 行内描述摘要:描述写好后,标题下透出第一行,列表不必点开也能读到。 */
/* 行内描述摘要已并入行的第二行(.fl-todo-sub),此处不再单独渲染。 */

.fl-todo-detail-close {
  align-self: flex-end;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--flomo-text-faint);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
}

.fl-todo-detail-close:hover { color: var(--flomo-text); background: var(--flomo-hover); }

/* The 列表/四象限 switch: quiet text tabs, the active one inked. */
.fl-todo-modes {
  display: flex;
  gap: 2px;
  margin-bottom: 10px;
  padding: 3px;
  border-radius: 999px;
  background: var(--flomo-input-bg);
  align-self: flex-start;
}

.fl-todo-modes button {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: var(--flomo-text-soft);
  padding: 4px 16px;
  border-radius: 999px;
  cursor: pointer;
}

.fl-todo-modes button[data-active="true"] {
  background: var(--flomo-bg);
  color: var(--flomo-text);
  font-weight: 600;
  box-shadow: var(--flomo-shadow);
}

/* The Eisenhower grid: two columns that collapse to one on a narrow screen. */
.fl-quadrants {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

@media (max-width: 720px) {
  .fl-quadrants { grid-template-columns: 1fr; }
}

.fl-quad {
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius);
  padding: 10px 12px;
  min-height: 120px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}

.fl-quad[data-quad="do"] { border-top: 3px solid var(--flomo-danger); }
.fl-quad[data-quad="plan"] { border-top: 3px solid var(--flomo-blue); }
.fl-quad[data-quad="delegate"] { border-top: 3px solid var(--flomo-warn-text); }
.fl-quad[data-quad="later"] { border-top: 3px solid var(--flomo-text-faint); }

.fl-quad-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.fl-quad-title { font-size: 13.5px; font-weight: 600; }

.fl-quad-hint { font-size: 11.5px; color: var(--flomo-text-faint); }

.fl-quad-count {
  margin-left: auto;
  font-size: 12px;
  color: var(--flomo-text-soft);
  font-variant-numeric: tabular-nums;
}

.fl-quad-empty { font-size: 12.5px; color: var(--flomo-text-faint); padding: 4px 0; }

.fl-quad-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.fl-quad-item {
  padding: 2px;
  border-radius: var(--flomo-radius-sm);
}

.fl-quad-item:hover { background: var(--flomo-hover); }

.fl-quad-parent { color: var(--flomo-text-faint); font-size: 12.5px; }

/* Planner controls fit the host column and compact quadrant rows. */
.fl-todo { min-width: 0; container: tasks / inline-size; }
.fl-todo h3 { margin: 12px 0; font-size: 14px; }
.fl-todo .fl-todo-modes {
  width: 100%; flex-wrap: wrap; background: transparent; padding: 0 0 10px;
  border-bottom: 1px solid var(--flomo-border-strong); border-radius: 0; gap: 4px 2px;
}
.fl-todo .fl-todo-modes button { padding: 7px 9px; border-radius: 7px; color: var(--flomo-text); }
.fl-todo-modes small { margin-left: 5px; color: var(--flomo-text-soft); font-variant-numeric: tabular-nums; }
.fl-todo .fl-todo-modes button:hover { background: var(--flomo-bg); }
.fl-todo .fl-todo-modes button[data-active=true], .fl-todo .fl-todo-modes button[data-active=true] small {
  color: var(--flomo-green); background: var(--flomo-green-soft); box-shadow: none;
}
.fl-task-tools, .fl-task-trash, .fl-task-remind, .fl-task-notice, .fl-task-fields {
  display: flex; align-items: center; flex-wrap: wrap; gap: 7px; min-width: 0;
  margin: 2px 0 10px; font-size: 12.5px; color: var(--flomo-text-soft);
}
.fl-task-tools label, .fl-task-remind label { display: flex; align-items: center; gap: 6px; }
.fl-task-tools input, .fl-task-tools select, .fl-task-fields input:not([type=checkbox]), .fl-task-fields select,
.fl-task-stats textarea, .fl-task-diary > div > button, .fl-task-trash button, .fl-task-remind button,
.fl-task-tools button:not(.fl-todo-head-add) {
  min-width: 0; max-width: 100%; padding: 6px 9px; border-radius: 7px; font: inherit; color: var(--flomo-text);
  background: var(--flomo-bg); border: 1px solid var(--flomo-border-strong); line-height: 1.45;
}
.fl-task-tools input[type=search] { flex: 1 1 180px; }
.fl-task-tools button:not(:disabled), .fl-task-remind button, .fl-task-diary button, .fl-task-trash button { cursor: pointer; }
.fl-todo button:disabled { cursor: default; opacity: .5; }
.fl-task-tools button:is([aria-pressed=true],[aria-expanded=true],:hover):not(:disabled),
.fl-task-diary > div > button:not(:disabled):hover, .fl-task-trash button:hover {
  color: var(--flomo-green); background: var(--flomo-green-soft); border-color: var(--flomo-green-soft);
}
.fl-todo .fl-todo-add { background: var(--flomo-bg); border-color: var(--flomo-border-strong); gap: 8px; padding: 9px 12px; }
.fl-todo .fl-todo-add:focus-within { border-color: var(--flomo-green); }
.fl-todo-add > .fl-todo-add-icon { background: none; box-shadow: none; color: var(--flomo-green); font-size: 20px; width: 18px; }
.fl-todo-add textarea {
  border: 0; background: transparent; padding: 3px 0; font: inherit; font-size: 14px; line-height: 1.6;
  color: var(--flomo-text); flex: 1; min-width: 0; outline: none; resize: none;
}
.fl-todo-add .fl-task-create {
  background: var(--flomo-accent); color: var(--flomo-on-accent); font: inherit; font-size: 13px;
  padding: 7px 12px; border: 0; border-radius: 6px; cursor: pointer; order: 3;
}
.fl-todo .fl-todo-quick { padding-left: 2px; }
.fl-todo .fl-todo-compose-detail { margin: 10px 0; }
.fl-task-preview { display: grid; gap: 4px; max-height: 150px; overflow: auto; padding: 8px; font-size: 12px; color: var(--flomo-text-soft); overflow-wrap: anywhere; }
.fl-task-preview button { justify-self: start; }
.fl-task-fields { align-items: end; gap: 10px; }
.fl-task-fields > label { display: grid; flex: 1 1 132px; min-width: 0; gap: 6px; font-size: 12px; }
.fl-task-fields > label > :is(input, select) { width: 100%; height: 35px; }
.fl-task-remind { width: 100%; margin: 4px 0; }
.fl-task-notice { justify-content: space-between; background: var(--flomo-green-soft); color: var(--flomo-green); border-radius: 6px; padding: 8px 12px; }
.fl-task-trash { padding: 12px; border-radius: 8px; background: var(--flomo-bg); border: 1px solid var(--flomo-border); }
.fl-task-trash > div { flex: 1; min-width: 100px; overflow-wrap: anywhere; }
.fl-task-trash strong, .fl-task-tools strong { color: var(--flomo-text); }
.fl-task-trash small { display: block; margin-top: 4px; }
.fl-task-trash button:last-child { color: var(--flomo-danger); }
.fl-todo .fl-todo-list > li + li { border-top: 1px solid var(--flomo-border); border-radius: 0; }
.fl-todo .fl-todo-line { align-items: center; gap: 8px; padding: 10px; }
.fl-todo .fl-todo-line > .fl-todo-check { margin-top: 0; }
.fl-todo .fl-todo-caret[aria-hidden] { display: none; }
.fl-todo .fl-todo-sub { flex-wrap: wrap; gap: 5px; min-width: 0; font-size: 12px; color: var(--flomo-text-soft); overflow-wrap: anywhere; }
.fl-todo .fl-todo-sub:empty { display: none; }
.fl-todo .fl-todo-text { overflow-wrap: anywhere; }
.fl-todo .fl-todo-sub-note { max-width: 100%; }
.fl-todo .fl-quad-parent, .fl-todo .fl-todo-compose-hint { color: var(--flomo-text-soft); }
.fl-task-link, .fl-task-star {
  border: 0; font: inherit; background: transparent; cursor: pointer; padding: 0; color: var(--flomo-green);
}
.fl-task-link:hover { text-decoration: underline; }
.fl-task-when { display: flex; align-items: center; gap: 7px; flex-shrink: 0; font-size: 12px; }
.fl-task-when .fl-task-link { display: flex; align-items: flex-end; flex-direction: column; gap: 2px; }
.fl-task-star { font-size: 21px; color: var(--flomo-text-faint); line-height: 1; padding: 3px; }
.fl-task-star[aria-pressed=true], .fl-task-star:hover { color: #dc9408; }
.fl-todo .fl-todo-actions, .fl-todo .fl-todo-remove { opacity: 1; }
.fl-todo .fl-todo-actions { align-items: center; }
.fl-todo .fl-todo-item > .fl-task-tools { padding: 6px 10px; margin-bottom: 0; }
.fl-todo .fl-todo-item > .fl-todo-detail { margin: 4px; }
.fl-todo .fl-todo-subprogress { margin-left: 40px; }
.fl-todo .fl-quad-list .fl-todo-list { border: 0; background: transparent; box-shadow: none; padding: 0; }
.fl-todo .fl-quad { min-width: 0; background: var(--flomo-bg); }
.fl-todo .fl-quad-item { display: block; padding: 0; }
.fl-todo .fl-quad-list { min-width: 0; }
.fl-todo .fl-quad-item .fl-todo-line { flex-wrap: wrap; padding: 8px 2px; }
.fl-todo .fl-quad-item .fl-todo-main { flex-basis: calc(100% - 60px); }
.fl-todo .fl-quad-item .fl-todo-actions { margin-left: auto; }
.fl-task-calendar { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; font-size: 12px; text-align: center; }
.fl-task-calendar strong { padding: 7px 0; font-weight: 500; color: var(--flomo-text-soft); }
.fl-task-calendar > div { min-height: 87px; padding: 3px; background: var(--flomo-bg); border: 1px solid var(--flomo-border-strong); border-radius: 7px; }
.fl-task-calendar [data-faded=true] { opacity: .55; }
.fl-task-calendar [data-selected=true], .fl-task-calendar [data-hover=true] { border-color: var(--flomo-green); background: var(--flomo-green-soft); }
.fl-task-calendar button { display: block; width: 100%; padding: 5px 2px; color: inherit; border: none; border-radius: 4px; background: transparent; cursor: pointer; font: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fl-task-calendar [data-current=true] button:first-child { color: var(--flomo-green); font-weight: 700; }
.fl-task-calendar small { margin-left: 4px; font-size: 10px; color: var(--flomo-green); }
.fl-task-calendar [draggable] { cursor: grab; background: var(--flomo-green-soft); text-align: left; color: var(--flomo-green); margin-top: 2px; }
.fl-task-calendar [data-deadline=true] { background: var(--flomo-warm-soft); color: var(--flomo-warm-text); }
.fl-task-stats { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }
.fl-task-stats textarea { width: 100%; resize: vertical; font-size: 13px; line-height: 1.75; }
.fl-task-chart { padding: 4px 14px 12px; background: var(--flomo-bg); border: 1px solid var(--flomo-border); border-radius: 10px; }
.fl-task-chart > div { display: flex; align-items: flex-end; }
.fl-task-chart button { flex: 1; padding: 0; font: inherit; font-size: 12px; background: transparent; border: 0; color: var(--flomo-text-soft); cursor: pointer; }
.fl-task-chart i { display: block; width: 42%; background: var(--flomo-green); margin: 5px auto; border-radius: 3px; }
.fl-task-diary > label { display: flex; gap: 6px; align-items: center; padding: 4px 0; overflow-wrap: anywhere; }
.fl-task-diary > div > button { margin-left: 12px; }
.fl-task-diary > div { margin: 8px 0; }
.fl-task-diary p { margin: 6px 0; color: var(--flomo-text-soft); overflow-wrap: anywhere; }
@container tasks (max-width: 620px) {
  .fl-todo .fl-quadrants { grid-template-columns: minmax(0, 1fr); }
  .fl-todo .fl-todo-add { flex-wrap: wrap; padding: 8px; gap: 5px; }
  .fl-todo-add textarea { flex-basis: calc(100% - 34px); }
  .fl-todo-add .fl-todo-ai-toggle { margin-left: auto; }
  .fl-todo .fl-todo-modes button { font-size: 12px; padding: 7px; }
  .fl-todo .fl-todo-line { flex-wrap: wrap; gap: 6px; padding: 8px 6px; }
  .fl-todo .fl-todo-main { flex-basis: calc(100% - 78px); }
  .fl-todo .fl-todo-actions { margin-left: auto; }
  .fl-todo .fl-todo-children { padding-left: 8px; margin-left: 4px; }
  .fl-todo .fl-todo-detail { padding: 8px; }
  .fl-todo .fl-todo-hints { display: none; }
  .fl-todo .fl-todo-head { padding: 2px 0 10px; gap: 3px; }
  .fl-todo-head .fl-task-tools { flex-wrap: nowrap; white-space: nowrap; }
  .fl-task-calendar > div { min-height: 60px; padding: 2px; }
  .fl-task-chart { padding-inline: 5px; }
  .fl-task-chart button { font-size: 10px; }
  .fl-task-tools input[type=search] { flex-basis: 100%; }
}

/* ── heatmap ─────────────────────────────────────────────────────────── */

/* The wrapper scrolls, not the grid, so the month labels travel with the cells
   they label instead of staying behind. */
.fl-heatmap-wrap { overflow-x: auto; padding-bottom: 4px; }

.fl-heatmap-months { position: relative; height: 20px; margin-top: 4px; }

.fl-heatmap-month {
  position: absolute;
  top: 0;
  font-size: 12px;
  line-height: 1;
  color: var(--flomo-text-faint);
  white-space: nowrap;
}

.fl-heatmap { display: flex; gap: 5px; }
.fl-heatmap-week { display: flex; flex-direction: column; gap: 5px; }

.fl-heatmap-cell {
  width: 16px;
  height: 16px;
  border: 0;
  padding: 0;
  border-radius: 4px;
  background: var(--flomo-border);
}

/* flomo marks today with an outlined cell and rings the day currently
   filtered in the feed — both sit above the colour fill. */
.fl-heatmap-today { box-shadow: inset 0 0 0 1.5px var(--flomo-text-soft); }

.fl-heatmap-active {
  box-shadow: inset 0 0 0 1.5px var(--flomo-green);
  border-radius: 4px;
}

/* Past days are doorways into that day's notes, so they take the pointer. */
button.fl-heatmap-cell { cursor: pointer; }
button.fl-heatmap-cell:hover { filter: brightness(0.9); }

.fl-heatmap-cell[data-level="1"] { background: var(--flomo-heat-1); }
.fl-heatmap-cell[data-level="2"] { background: var(--flomo-heat-2); }
.fl-heatmap-cell[data-level="3"] { background: var(--flomo-heat-3); }
.fl-heatmap-cell[data-level="4"] { background: var(--flomo-green); }

.fl-stats-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 22px;
  margin: 14px 0 0;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
}

.fl-stats-strip strong { color: var(--flomo-text); font-weight: 600; }

/* The one count that belongs to the list rather than to the corpus. Quiet, and
   tight against the feed, so it reads as a caption rather than a dashboard. */
.fl-list-stats {
  gap: 16px;
  margin: 14px 0 4px;
  font-size: 12px;
  color: var(--flomo-text-faint);
}

.fl-feed { scroll-margin-top: 12px; outline: none; }
.fl-pagination, .fl-page-range, .fl-page-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fl-pagination {
  flex-wrap: wrap;
  justify-content: space-between;
  margin: 14px 0 10px;
  color: var(--flomo-text-soft);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.fl-page-range { flex-wrap: wrap; gap: 12px; }
.fl-page-controls { gap: 4px; color: var(--flomo-text); }
.fl-page-controls button, .fl-page-controls select, .fl-page-jump {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  height: 32px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  background: var(--flomo-bg);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.fl-page-controls button { width: 32px; padding: 0; flex: none; }
.fl-page-controls svg { fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; }
.fl-page-controls button:disabled { color: var(--flomo-text-faint); cursor: default; }
.fl-page-controls button:enabled:hover, .fl-page-controls select:hover,
.fl-page-jump:hover, .fl-page-jump:focus-within {
  color: var(--flomo-green);
  border-color: var(--flomo-green);
}
.fl-page-jump { position: relative; min-width: 82px; white-space: nowrap; }
.fl-page-jump select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; }
@media (max-width: 720px), (pointer: coarse) {
  .fl-page-controls { justify-content: space-between; width: 100%; font-size: 13px; }
  .fl-page-controls button, .fl-page-controls select, .fl-page-jump { height: 38px; }
  .fl-page-controls button { width: 38px; }
  .fl-page-jump { flex: 1; }
}

/* The corpus numbers above the calendar, laid out the way flomo lays them out:
   three large quiet grey figures spread across the column, labels beneath, and
   every one of them a button into the stats dialog. */
.fl-corpus-stats {
  display: flex;
  justify-content: space-between;
  padding: 0 10px 16px;
}

.fl-stat-button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  border: 0;
  background: transparent;
  padding: 0;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.fl-stat-button strong {
  font-size: 26px;
  font-weight: 600;
  line-height: 1.15;
  color: var(--flomo-text-soft);
  font-variant-numeric: tabular-nums;
}

.fl-stat-button:hover strong { color: var(--flomo-text); }

.fl-stat-button span {
  font-size: 12px;
  color: var(--flomo-text-faint);
}

/* The calendar lives in the column, so it is inset to line up with the rows
   above and below it rather than running to the edges. */
.fl-sidebar .fl-heatmap-wrap { padding: 0 8px 14px; }

/* ── stats modal ─────────────────────────────────────────────────────── */

.fl-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--flomo-scrim-strong);
}

.fl-modal {
  display: flex;
  flex-direction: column;
  width: min(980px, 100%);
  max-height: 100%;
  overflow-y: auto;
  padding: 20px 24px 24px;
  border-radius: 14px;
  background: var(--flomo-bg);
  /* The dialog scrolls by wheel and by drag; the rail itself is visual noise,
     so it is hidden on every engine while the scrolling stays. */
  scrollbar-width: none;
}

.fl-modal::-webkit-scrollbar { display: none; }

.fl-modal-head {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
}

.fl-modal-title { font-size: 16px; font-weight: 600; }

.fl-modal-close {
  position: absolute;
  top: 0;
  right: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 18px;
  line-height: 1;
  color: var(--flomo-text-soft);
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
}

.fl-modal-close:hover { background: var(--flomo-hover); color: var(--flomo-text); }

/* ── table grid editor ──────────────────────────────────────────────────── */

/* Only the grid scrolls. Keep the header and actions above the soft keyboard. */
dialog.fl-modal-overlay[data-table] {
  margin: 0;
  border: 0;
  width: 100%;
  height: 100dvh;
  max-width: none;
  max-height: none;
  padding: min(4dvh, 36px) min(3vw, 48px);
  color: inherit;
  background: transparent;
  overflow: hidden;
  overscroll-behavior: contain;
  container-type: size;
}
dialog.fl-modal-overlay[data-table]:not([open]) { display: none; }
dialog.fl-modal-overlay[data-table]::backdrop { background: var(--flomo-scrim); }

.fl-table-modal {
  width: min(var(--table-width), 100%);
  min-width: 0;
  padding: 16px 20px;
  overflow: hidden;
  box-shadow: 0 16px 64px #12291e24;
}
.fl-table-modal .fl-modal-head {
  justify-content: flex-start;
  gap: 12px;
  flex: none;
  color: var(--flomo-text-soft);
  font-size: 13px;
  margin-bottom: 12px;
}
.fl-table-modal .fl-modal-title { color: var(--flomo-text); }
.fl-table-modal .fl-modal-head .fl-button {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 9px;
  color: var(--flomo-text);
}
.fl-table-modal .fl-modal-close {
  position: static;
  line-height: 1;
  font-size: 22px;
  padding: 5px 9px;
}
.fl-table-modal > small {
  flex: none;
  font-size: 12px;
  color: var(--flomo-text-soft);
  margin-top: 10px;
}
.fl-grid-scroll {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
}
.fl-table-grid {
  width: 100%;
  border-spacing: 0;
  border-collapse: separate;
  table-layout: fixed;
}
.fl-table-grid thead {
  position: sticky;
  top: 0;
  z-index: 1;
  box-shadow: 0 1px 0 var(--flomo-border-strong);
}
.fl-table-grid th { position: relative; }

.fl-table-grid th,
.fl-table-grid td {
  border: 0;
  padding: 0;
  vertical-align: top;
}
.fl-table-grid :is(td, th) + :is(td, th) { border-left: 1px solid var(--flomo-border-strong); }
.fl-table-grid tbody tr + tr td { border-top: 1px solid var(--flomo-border-strong); }
.fl-table-grid thead th { background: var(--flomo-bg-sunken); }
.fl-table-grid tbody tr:focus-within { background: var(--flomo-bg-sunken); }

.fl-table-cell {
  display: block;
  width: 100%;
  min-height: 38px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 14px;
  color: inherit;
  padding: 8px 10px;
  outline: 0;
}

.fl-table-cell:focus { background: var(--flomo-green-soft); box-shadow: inset 0 0 0 1.5px var(--flomo-green); }

.fl-table-coltools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
  padding: 0 5px 5px;
}

.fl-table-coltools select {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--flomo-text-soft);
  outline: 0;
  cursor: pointer;
  max-width: 56px;
}

.fl-table-x {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 14px;
  line-height: 1;
  color: var(--flomo-text-faint);
  padding: 2px 5px;
  border-radius: 4px;
  cursor: pointer;
}

.fl-table-x:hover { background: var(--flomo-hover); color: var(--flomo-danger); }
.fl-table-x:disabled { opacity: 0.35; cursor: default; }
.fl-table-x:disabled:hover { background: transparent; color: var(--flomo-text-faint); }

/* The right-hand gutter column holds nothing but per-row delete buttons. */
.fl-table-gutter {
  width: 30px;
  text-align: center;
}

.fl-table-gutter .fl-table-x { padding: 8px 6px; }

.fl-table-foot {
  flex: none;
  white-space: nowrap;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
}

.fl-table-adds { display: flex; gap: 6px; }

.fl-table-add {
  border: 1px dashed var(--flomo-border-strong);
  border-radius: var(--flomo-radius-sm);
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: var(--flomo-text-soft);
  padding: 6px 10px;
  cursor: pointer;
}

.fl-table-add:hover { border-color: var(--flomo-green); color: var(--flomo-green); background: var(--flomo-green-soft); }

.fl-table-actions { display: flex; gap: 8px; }
.fl-table-foot button { min-height: 36px; }
dialog.fl-modal-overlay[data-table=expanded] { padding: 0; }
[data-table=expanded] .fl-table-modal { width: 100%; height: 100%; border-radius: 0; }
[data-table=expanded] .fl-grid-scroll { flex: 1; }

@media (max-width: 720px), (max-height: 480px) {
  dialog.fl-modal-overlay[data-table] { padding: 0; }
  .fl-table-modal {
    width: 100%;
    height: 100%;
    border-radius: 0;
    padding: max(8px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right))
      max(8px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
  }
  .fl-table-modal .fl-modal-head { margin-bottom: 8px; }
  .fl-table-modal .fl-modal-head .fl-button, .fl-table-modal > small[data-hint=true] { display: none; }
  .fl-table-modal .fl-modal-close { margin-left: auto; }
  .fl-grid-scroll { flex: 1; }
  .fl-table-cell { min-height: 42px; font-size: 16px; }
  .fl-table-coltools { padding: 0 4px 4px; }
  .fl-table-coltools select { font-size: 14px; height: 30px; }
  .fl-table-x { min-width: 30px; min-height: 30px; font-size: 16px; }
  .fl-table-foot { margin-top: 8px; gap: 4px; }
  .fl-table-foot button { min-height: 40px; padding: 6px 8px; font-size: 14px; }
  .fl-table-adds, .fl-table-actions { gap: 4px; }
}
@media (max-width: 359px) {
  .fl-table-foot button { padding-inline: 5px; font-size: 13px; }
}
@container (max-height: 320px) {
  .fl-table-modal { padding-block: 4px; }
  .fl-table-modal .fl-modal-head { margin-bottom: 4px; }
  .fl-table-modal > small[data-hint=true] { display: none; }
  .fl-table-foot { margin-top: 4px; }
  .fl-table-foot button, .fl-table-cell { min-height: 32px; padding-block: 3px; }
  .fl-table-coltools { padding-block: 0; }
}
@container (max-height: 210px) {
  .fl-table-grid thead { position: static; }
}

/* The 月/年 pill: a quiet grey track with the active side lifted onto white. */
.fl-seg {
  align-self: center;
  display: flex;
  margin-bottom: 18px;
  padding: 3px;
  border-radius: 999px;
  background: var(--flomo-input-bg);
}

.fl-seg-option {
  min-width: 88px;
  padding: 5px 22px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  font: inherit;
  font-size: 13.5px;
  color: var(--flomo-text-soft);
  cursor: pointer;
}

.fl-seg-option[data-active="true"] {
  background: var(--flomo-bg);
  color: var(--flomo-text);
  font-weight: 600;
  box-shadow: var(--flomo-shadow);
}

.fl-year-block { margin-bottom: 28px; }
.fl-year-block:last-child { margin-bottom: 0; }

.fl-year-title { margin: 0 0 14px; font-size: 22px; font-weight: 600; }

.fl-year-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0 0 14px;
}

.fl-year-head .fl-year-title { margin: 0; }

.fl-month-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 18px;
}

.fl-month-card {
  padding: 18px 18px 14px;
  border: 1px solid var(--flomo-border);
  border-radius: 12px;
}

.fl-month-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.fl-month-title { margin: 0; font-size: 19px; font-weight: 600; letter-spacing: 1px; }

.fl-card-export {
  display: flex;
  border: 0;
  background: transparent;
  color: var(--flomo-text-faint);
  padding: 4px;
  border-radius: 6px;
  cursor: pointer;
}

.fl-card-export:hover { background: var(--flomo-hover); color: var(--flomo-text); }

.fl-card-export:disabled { opacity: 0.35; cursor: default; }
.fl-card-export:disabled:hover { background: transparent; color: var(--flomo-text-faint); }

.fl-month-stats {
  display: flex;
  justify-content: space-between;
  margin: 0 0 12px;
  font-size: 12.5px;
  color: var(--flomo-text-faint);
}

.fl-month-stats strong { color: var(--flomo-text-soft); font-weight: 600; }

.fl-cal-weekdays,
.fl-cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px 4px; }

.fl-cal-weekdays { margin-bottom: 2px; }

.fl-cal-weekdays span {
  text-align: center;
  font-size: 11.5px;
  color: var(--flomo-text-faint);
}

.fl-cal-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.fl-cal-num {
  font-size: 11px;
  line-height: 1;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

.fl-cal-cell {
  width: 100%;
  height: 26px;
  border: 0;
  padding: 0;
  border-radius: 4px;
  background: var(--flomo-border);
}

button.fl-cal-cell { cursor: pointer; }
button.fl-cal-cell:hover { filter: brightness(0.9); }

/* The month cards shade by the same scale as the sidebar calendar. */
.fl-cal-cell[data-level="1"] { background: var(--flomo-heat-1); }
.fl-cal-cell[data-level="2"] { background: var(--flomo-heat-2); }
.fl-cal-cell[data-level="3"] { background: var(--flomo-heat-3); }
.fl-cal-cell[data-level="4"] { background: var(--flomo-green); }

/* The three per-year charts: notes blue, characters green, days red — each
   twelve monthly bars over a right-hand tick rail, flomo's 年 view. */
.fl-chart-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 18px;
}

.fl-chart-card {
  padding: 18px 18px 12px;
  border: 1px solid var(--flomo-border);
  border-radius: 12px;
}

.fl-chart-head { display: flex; align-items: baseline; gap: 6px; margin-bottom: 12px; }

.fl-chart-num { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }

.fl-chart-unit { font-size: 12.5px; color: var(--flomo-text-faint); }

.fl-chart-body { display: flex; gap: 10px; }

.fl-chart-plot { flex: 1; min-width: 0; }

.fl-chart-bars {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: 230px;
  padding: 0 6px;
}

.fl-chart-bar {
  width: 14px;
  border-radius: 4px 4px 0 0;
  background: var(--flomo-border);
}

.fl-chart-bar[data-tone="blue"] { background: #6f86ff; }
.fl-chart-bar[data-tone="green"] { background: #3ec57a; }
.fl-chart-bar[data-tone="red"] { background: #f2857d; }

.fl-chart-months {
  display: flex;
  justify-content: space-between;
  padding: 6px 6px 0;
}

.fl-chart-months span { font-size: 10.5px; color: var(--flomo-text-faint); }

.fl-chart-ticks {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 230px;
  padding: 0 0 26px 6px;
  border-left: 1px dashed var(--flomo-border-strong);
  text-align: right;
}

.fl-chart-ticks span {
  font-size: 10.5px;
  line-height: 1;
  color: var(--flomo-text-faint);
  font-variant-numeric: tabular-nums;
}

/* ── AI 洞察 ─────────────────────────────────────────────────────────── */

.fl-insight-hero { margin-bottom: 18px; }

.fl-insight-slogan { margin: 0 0 6px; font-size: 20px; font-weight: 600; }

.fl-insight-slogan-accent { color: var(--flomo-green); }

.fl-insight-statsline { margin: 0 0 10px; font-size: 12.5px; color: var(--flomo-text-faint); }

.fl-insight-scope { display: flex; flex-wrap: wrap; gap: 6px; }

.fl-insight-scope-option {
  border: 1px solid var(--flomo-border-strong);
  border-radius: 999px;
  background: transparent;
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 12px;
  padding: 3px 12px;
  cursor: pointer;
}

.fl-insight-scope-option:hover { background: var(--flomo-hover); }

.fl-insight-scope-option[data-active="true"] {
  background: var(--flomo-accent);
  border-color: var(--flomo-accent);
  color: var(--flomo-on-accent);
}

.fl-insight-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}

.fl-insight-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 14px;
}

.fl-insight-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px;
  border: 1px solid var(--flomo-border);
  border-radius: 12px;
  background: var(--flomo-bg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.fl-insight-card:hover { border-color: var(--flomo-green); }

.fl-insight-card:disabled { opacity: 0.5; cursor: default; }

.fl-insight-emoji { font-size: 26px; flex: none; }

.fl-insight-card-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }

.fl-insight-name { font-weight: 600; }

.fl-insight-by {
  font-style: normal;
  font-weight: 400;
  font-size: 11.5px;
  color: var(--flomo-text-faint);
}

.fl-insight-desc {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--flomo-text-soft);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.fl-insight-running {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 4px;
  font-size: 13px;
  color: var(--flomo-text-soft);
}

.fl-insight-result {
  border: 1px solid var(--flomo-border);
  border-radius: 12px;
  background: var(--flomo-bg);
  padding: 18px 20px;
}

.fl-insight-result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
  color: var(--flomo-text-soft);
  margin-bottom: 10px;
}

.fl-insight-result-actions { display: flex; gap: 8px; }

.fl-insight-result-body { font-size: 14.5px; line-height: 1.85; }

.fl-insight-save-row { display: flex; align-items: center; gap: 10px; margin-top: 12px; }

.fl-insight-saved { font-size: 12.5px; color: var(--flomo-green); }

/* ── 记录统计页: month digest, trailing-year heatmap, chart cards ───── */

/* 月度: the month picker, five headline numbers, one bar per day. */
.fl-ms { margin-bottom: 26px; }

.fl-ms-select {
  appearance: none;
  border: 0;
  background: transparent
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='6'%3E%3Cpath d='M1 1.5l3 3 3-3' fill='none' stroke='%238a8a8a' stroke-width='1.4' stroke-linecap='round'/%3E%3C/svg%3E")
    no-repeat right center;
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  color: var(--flomo-text);
  padding: 0 14px 0 0;
  cursor: pointer;
}

.fl-ms-nums {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 34px;
  margin: 12px 0 18px;
}

.fl-ms-num { display: flex; flex-direction: column; gap: 3px; }

.fl-ms-num strong {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.3px;
  color: var(--flomo-text);
}

.fl-ms-num span { font-size: 11px; color: var(--flomo-text-faint); }

.fl-ms-chart { display: flex; gap: 10px; }

.fl-ms-bars {
  flex: 1;
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 160px;
  border-bottom: 1px solid var(--flomo-border-strong);
}

.fl-ms-bars i {
  flex: 1 1 0;
  min-width: 2px;
  border-radius: 1.5px 1.5px 0 0;
  background: var(--flomo-green);
  opacity: 0.85;
}

.fl-ms-bars i[data-on="false"] { background: var(--flomo-border); opacity: 1; }

.fl-ms-ticks {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-end;
  height: 160px;
  font-size: 10px;
  color: var(--flomo-text-faint);
}

/* 最近一年: 53 fluid week columns, month labels below, weekday rail right. */
.fl-ry { margin-bottom: 26px; }

.fl-ry-title {
  margin: 0 0 12px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--flomo-text);
}

.fl-ry-grid { display: flex; gap: 8px; }

.fl-ry-columns { flex: 1; min-width: 0; }

.fl-ry-weeks { display: flex; gap: 3px; }

.fl-ry-week {
  flex: 1 1 0;
  min-width: 0;
  display: grid;
  grid-template-rows: repeat(7, auto);
  /* The final column holds fewer than 7 days; without this, the flex-stretch
     slack inflates its rows into tall pills instead of leaving them square. */
  align-content: start;
  gap: 3px;
}

.fl-ry-cell {
  width: 100%;
  aspect-ratio: 1;
  border: 0;
  padding: 0;
  border-radius: 2px;
  background: var(--flomo-border);
  font: inherit;
}

button.fl-ry-cell { cursor: pointer; }
button.fl-ry-cell:hover { box-shadow: 0 0 0 1.5px var(--flomo-green); }

.fl-ry-cell[data-level="1"] { background: var(--flomo-heat-1); }
.fl-ry-cell[data-level="2"] { background: var(--flomo-heat-2); }
.fl-ry-cell[data-level="3"] { background: var(--flomo-heat-3); }
.fl-ry-cell[data-level="4"] { background: var(--flomo-green); }

.fl-ry-cell[data-today="true"] { box-shadow: inset 0 0 0 1.5px var(--flomo-text-soft); }

.fl-ry-rail {
  align-self: flex-start;
  display: grid;
  gap: 3px;
}

.fl-ry-rail span {
  font-size: 10px;
  color: var(--flomo-text-faint);
  display: flex;
  align-items: center;
}

/* Month labels sit *under* the grid, the axis reading up into the cells; each
   anchors to the column where its month begins ((100% + gap) / 53 = one pitch). */
.fl-ry-months {
  position: relative;
  margin-top: 6px;
  height: 15px;
  font-size: 10.5px;
  color: var(--flomo-text-faint);
}

.fl-ry-months span { position: absolute; top: 0; white-space: nowrap; }

/* 图表卡片: the six PRO cards and the lightbox 查看 opens. */
.fl-chart-svg { display: block; width: 100%; height: auto; }

.fl-chart-label { font-size: 10px; fill: var(--flomo-text-soft); }
.fl-chart-label-faint { fill: var(--flomo-text-faint); }
.fl-chart-label-inverse { fill: #fff; font-weight: 600; }

.fl-chart-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 90px;
  height: 100%;
  font-size: 12px;
  color: var(--flomo-text-faint);
}

.fl-donut { width: 100%; }

.fl-donut-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-top: 8px;
  font-size: 11.5px;
  color: var(--flomo-text-soft);
}

.fl-donut-legend i {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  margin-right: 5px;
}

.fl-pcards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.fl-pcard {
  display: flex;
  gap: 14px;
  padding: 14px;
  border: 1px solid var(--flomo-border);
  border-radius: var(--flomo-radius);
  background: var(--flomo-bg);
}

.fl-pcard-chart {
  flex: 0 0 118px;
  align-self: center;
}

.fl-pcard-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.fl-pcard-meta h3 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--flomo-text);
  display: flex;
  align-items: center;
  gap: 6px;
}

.fl-pcard-pro {
  font-style: normal;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.5px;
  color: #f5c451;
  background: var(--flomo-chip-dark);
  padding: 1px 5px;
  border-radius: 4px;
}

.fl-pcard-meta p {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--flomo-text-faint);
}

.fl-pcard-view {
  border: 0;
  background: none;
  padding: 0;
  margin-top: auto;
  font: inherit;
  font-size: 12px;
  color: var(--flomo-blue);
  cursor: pointer;
}

.fl-pcard-view:hover { text-decoration: underline; }

.fl-chartbox-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--flomo-scrim-strong);
}

.fl-chartbox {
  width: min(560px, 100%);
  max-height: calc(100vh - 64px);
  overflow: auto;
  background: var(--flomo-bg);
  border-radius: 12px;
  padding: 18px 20px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.18);
}

.fl-chartbox-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.fl-chartbox-head h3 { margin: 0; font-size: 14px; color: var(--flomo-text); }

.fl-chartbox-close {
  border: 0;
  background: none;
  padding: 0 2px;
  font-size: 18px;
  line-height: 1;
  color: var(--flomo-text-faint);
  cursor: pointer;
}

.fl-chartbox-close:hover { color: var(--flomo-text); }

/* 每日回顾 scope settings: rows of label + segmented options. */
.fl-review-settings {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
  padding: 14px 16px;
  border: 1px solid var(--flomo-border);
  border-radius: 12px;
  background: var(--flomo-bg);
}

.fl-review-setting { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }

.fl-review-label {
  flex: none;
  width: 60px;
  font-size: 12px;
  color: var(--flomo-text-faint);
}

.fl-review-options { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }

.fl-review-option {
  border: 1px solid var(--flomo-border-strong);
  border-radius: 999px;
  background: transparent;
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 12px;
  padding: 3px 12px;
  cursor: pointer;
}

.fl-review-option:hover { background: var(--flomo-hover); }

.fl-review-option[data-active="true"] {
  background: var(--flomo-accent);
  border-color: var(--flomo-accent);
  color: var(--flomo-on-accent);
}

.fl-review-tag {
  border: 1px solid var(--flomo-border-strong);
  border-radius: 6px;
  background: var(--flomo-bg);
  color: var(--flomo-text);
  font: inherit;
  font-size: 12px;
  padding: 3px 8px;
}

.fl-insight-history { margin-top: 18px; }

.fl-insight-history-toggle {
  border: 0;
  background: transparent;
  color: var(--flomo-text-soft);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  padding: 4px 0;
}

.fl-insight-history-toggle:hover { color: var(--flomo-green); }

.fl-insight-history-empty { font-size: 13px; color: var(--flomo-text-faint); }

.fl-insight-history-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid var(--flomo-border);
}

.fl-insight-history-open {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: var(--flomo-text);
  cursor: pointer;
  padding: 4px 0;
  text-align: left;
}

.fl-insight-history-open:hover { color: var(--flomo-green); }

.fl-insight-history-time { font-size: 11.5px; color: var(--flomo-text-faint); }

.fl-settings-title { margin: 0 0 8px; font-size: 15px; font-weight: 600; }

.fl-key-settings { margin-top: 16px; }
.fl-key-settings header, .fl-key-grid > div {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.fl-key-settings .fl-settings-title { margin: 0; }
.fl-key-settings .fl-review-note { margin: 9px 0 13px; }
.fl-key-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); column-gap: 28px; }
.fl-key-grid > div { border-top: 1px solid var(--flomo-border); font-size: 13px; padding: 8px 0; }
.fl-key-grid button {
  min-width: 118px; padding: 5px 8px; border: 1px solid var(--flomo-border); border-radius: 6px;
  color: inherit; font: 12px/1.5 var(--flomo-mono); background: var(--flomo-bg-sunken); cursor: pointer;
}
.fl-key-grid button:focus-visible { outline: 2px solid var(--flomo-green); outline-offset: 2px; }
.fl-key-grid button:is(:hover, [aria-pressed=true]) { color: var(--flomo-green); border-color: currentColor; }
.fl-key-settings [role=status] { font-size: 13px; color: var(--flomo-text-soft); }
.fl-key-settings [role=status]:not(:empty) { margin-top: 10px; }

.fl-edit-settings { margin-top: 16px; }

/* The appearance panel: one choice per row, then the three text metrics. */
.fl-appearance { margin-top: 16px; }
.fl-appearance-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.fl-appearance-row .fl-field-label { margin-bottom: 0; }
.fl-edit-settings-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr));
  gap: 0 16px;
}
.fl-edit-settings-fields input[aria-invalid=true] { border-color: var(--flomo-danger); }
.fl-edit-settings-footer {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px;
  color: var(--flomo-text-soft); font-size: 12.5px;
}
.fl-edit-settings-footer span { flex: 1 1 210px; }
.fl-edit-settings-footer button { margin-left: auto; }

/* The settings category switch: quiet pill tabs, the active one lifted. */
.fl-settings-tabs {
  display: flex;
  gap: 2px;
  width: fit-content;
  max-width: 100%;
  overflow-x: auto;
  margin-bottom: 16px;
  padding: 3px;
  border-radius: 999px;
  background: var(--flomo-input-bg);
}

.fl-settings-tabs button {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: var(--flomo-text-soft);
  padding: 6px 18px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}

.fl-settings-tabs button:hover { color: var(--flomo-text); }

.fl-settings-tabs button[data-active="true"] {
  background: var(--flomo-bg);
  color: var(--flomo-text);
  font-weight: 600;
  box-shadow: var(--flomo-shadow);
}

/* Tag manager vocabulary: chips flow several to a line with no scroll box.
   The delete cross sits on the chip's top-right corner and shows on hover or
   keyboard focus; touch screens, where hover does not exist, show it always. */
.fl-tag-cloud {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 8px;
  margin-top: 14px;
}

.fl-tag-chip {
  position: relative;
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  max-width: 100%;
  padding: 5px 12px 5px 10px;
  border-radius: 999px;
  background: var(--flomo-input-bg);
  font-size: 13px;
  line-height: 1.5;
  color: var(--flomo-text);
}

.fl-tag-chip-name { overflow-wrap: anywhere; }

.fl-tag-chip-count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--flomo-text-soft);
}

.fl-tag-chip-del {
  position: absolute;
  top: -7px;
  right: -6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--flomo-danger-fill);
  color: var(--flomo-on-accent);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.fl-tag-chip:hover .fl-tag-chip-del,
.fl-tag-chip:focus-within .fl-tag-chip-del {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: none) {
  .fl-tag-chip-del { opacity: 0.85; pointer-events: auto; }
}

/* ── misc ────────────────────────────────────────────────────────────── */

.fl-loading { padding: 80px 0; text-align: center; color: var(--flomo-text-faint); font-size: 14px; }

.fl-spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  margin-right: 8px;
  vertical-align: -2px;
  border: 2px solid var(--flomo-border-strong);
  border-top-color: var(--flomo-green);
  border-radius: 50%;
  animation: fl-spin 0.7s linear infinite;
}

@keyframes fl-spin { to { transform: rotate(360deg); } }

.fl-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@media (max-width: 720px) {
  /* The sidebar becomes a horizontal strip rather than disappearing. Hiding it
     outright — which is what this used to do — leaves a phone with no way to
     reach the review, the random walk, the settings or any tag: the app quietly
     loses most of its navigation on the device it is most likely to be used on. */
  .fl-root { flex-direction: column; gap: 0; padding: 0; }

  .fl-sidebar {
    width: 100%;
    align-self: auto;
    flex-direction: row;
    align-items: center;
    gap: 2px;
    padding: 8px 10px;
    overflow-x: auto;
    overflow-y: hidden;
    border-bottom: 1px solid var(--flomo-border);
  }

  .fl-brand { padding: 0 8px 0 2px; font-size: 14px; }
  .fl-sidebar-section { display: none; }
  .fl-tag-list { flex-direction: row; gap: 2px; }
  /* Even at 156px tall, the calendar is a third of a phone screen, and in a
     horizontal strip half of it is clipped off-screen anyway. The stacked
     corpus numbers read no better sideways, so the strip keeps what a phone
     can actually use: the navigation and the tags. */
  .fl-corpus-stats,
  .fl-sidebar .fl-heatmap-wrap { display: none; }

  .fl-nav-item,
  .fl-tag-row {
    width: auto;
    white-space: nowrap;
    padding: 6px 10px;
    font-size: 13px;
  }

  .fl-sidebar-foot { margin: 0; padding: 0; display: flex; gap: 2px; }
  /* No keyboard to hint at, and no room for the stats. */
  .fl-sidebar-foot .fl-stats-strip,
  .fl-shortcut-hint { display: none; }

  .fl-main { flex: 1; width: 100%; min-height: 0; }
  .fl-column { padding: 16px 14px 80px; }
  .fl-column-head { margin-bottom: 14px; }
  .fl-column-title { font-size: 17px; }
  .fl-title-toggle { font-size: 17px; }
  .fl-search { min-width: 0; flex: 1; }
  /* No physical keyboard on this size, so the hint is only noise. */
  .fl-search-kbd { display: none; }

  .fl-memo { display: flex; flex-direction: column; }
}
` + EDITOR_CSS + TOOLBAR_CSS + MEDIA_CSS + WRITING_TOOLS_CSS + NOTE_TABS_CSS + LINK_TOOLS_CSS

/**
 * Inject the stylesheet once per document.
 *
 * Idempotent, so both the web app and the DSH panel can call it on every mount
 * without stacking duplicate `<style>` elements.
 * @param doc - the document to inject into; defaults to the current one.
 * @returns the style element, or `null` when there is no DOM (SSR, tests).
 */
export function injectFlomoStyles(doc: Document | undefined = globalThis.document): HTMLStyleElement | null {
  if (!doc) return null
  const existing = doc.getElementById(STYLE_ELEMENT_ID)
  if (existing instanceof HTMLStyleElement) return existing
  const style = doc.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = FLOMO_CSS
  doc.head.append(style)
  return style
}
