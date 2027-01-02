export const NOTE_TABS_CSS = `
.fl-note-tabs, .fl-tab-strip, .fl-note-tab, .fl-picker-item, .fl-note-reference > header {
  display: flex; align-items: center; gap: 4px; min-width: 0;
}
.fl-note-tabs {
  margin: -4px 0 16px; border-bottom: 1px solid var(--flomo-border);
  color: var(--flomo-text-soft); font-size: 13px;
}
.fl-tab-strip { overflow-x: auto; scrollbar-width: thin; overscroll-behavior-inline: contain; }
.fl-tab-strip[data-dragging=true] button { pointer-events: none; }
.fl-note-tab {
  max-width: min(178px,55vw); flex: none; gap: 0; border-bottom: 2px solid transparent;
  -webkit-touch-callout: none; -webkit-user-select: none; user-select: none;
}
.fl-note-tab[data-active=true] {
  color: var(--flomo-green); border-color: currentColor; background: var(--flomo-green-soft);
  border-radius: var(--flomo-radius-sm) var(--flomo-radius-sm) 0 0;
}
.fl-note-tabs button, .fl-picker-item button {
  background: none; border: 0; cursor: pointer; font: inherit; color: inherit;
  min-width: 32px; min-height: 34px; padding: 0 6px; border-radius: var(--flomo-radius-sm);
}
.fl-note-tabs > button, .fl-note-tab button + button, .fl-picker-item button + button {
  display: grid; place-items: center; flex: none; font-size: 18px;
}
.fl-note-tab button:first-child, .fl-picker-item span, .fl-note-reference > header strong, .fl-tab-menu small {
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.fl-note-tab button:first-child { text-align: left; padding-inline: 10px 0; }
.fl-note-tab[data-drop=before] { box-shadow: inset 2px 0 var(--flomo-green); }
.fl-note-tab[data-drop=after] { box-shadow: inset -2px 0 var(--flomo-green); }
.fl-note-tab [data-status] {
  display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: 1px;
  background: var(--flomo-warn-text);
}
.fl-note-tab [data-status="待同步"] { border: 1.5px solid currentColor; background: transparent; }
.fl-memo-menu.fl-tab-menu { position: fixed; right: auto; max-width: calc(100vw - 12px); overscroll-behavior: contain; }
.fl-tab-menu small { display: block; padding: 5px 10px; color: var(--flomo-text-soft); font-size: 12px; }
.fl-tab-menu button:disabled { opacity: .5; cursor: default; background: none; }
.fl-tab-menu button:focus-visible { outline: 2px solid var(--flomo-green); outline-offset: -2px; }
.fl-reopen {
  display: block; width: 100%; border: none; padding: 6px 10px; color: var(--flomo-green);
  cursor: pointer; text-align: left; font: inherit; background: transparent;
  text-overflow: ellipsis; white-space: nowrap; overflow: hidden; border-radius: var(--flomo-radius-sm);
}
.fl-reopen:hover { background: var(--flomo-hover); }
.fl-note-navigation { display: flex; flex: none; }
.fl-note-navigation button { display: grid; place-items: center; min-width: 28px; padding: 0; }
.fl-note-navigation button:disabled { opacity: .38; cursor: default; }
.fl-note-tabs button:enabled:hover, .fl-picker-item:hover { background: var(--flomo-hover); color: var(--flomo-text); }
.fl-note-tabs button:focus-visible { outline: 2px solid var(--flomo-green); outline-offset: -2px; }
.fl-note-tabs button[aria-pressed=true] { color: var(--flomo-green); background: var(--flomo-green-soft); }
.fl-picker-hint { display: flex; justify-content: space-between; flex-wrap: wrap; font-size: 12px; margin: 12px 0 6px; }
.fl-note-picker { max-height: min(48dvh, 420px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.fl-picker-item { border-radius: var(--flomo-radius-sm); padding-inline: 3px; }
.fl-picker-item[aria-selected=true] { background: var(--flomo-green-soft); color: var(--flomo-green); }
.fl-picker-item button:first-child {
  flex: 1; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 43px;
}
.fl-picker-item small { color: var(--flomo-text-soft); font-size: 12px; flex: none; }
.fl-note-layout[data-split=true] {
  display: grid; align-items: start;
  grid-template-columns: clamp(300px,calc(var(--main-share,58%) - 9px),calc(100% - 318px)) 18px minmax(0,1fr);
}
.fl-split-handle {
  display: grid; place-items: center; align-self: stretch; cursor: col-resize;
  touch-action: none; user-select: none; border-radius: var(--flomo-radius-sm);
}
.fl-split-handle::before {
  content: ''; width: 3px; height: 100%; border-radius: 2px; background: var(--flomo-border);
}
.fl-split-handle:is(:hover,:focus-visible,:active)::before { background: var(--flomo-green); }
.fl-split-handle:focus-visible { outline: 2px solid var(--flomo-green); outline-offset: -2px; }
.fl-note-reference {
  position: sticky; top: 16px; max-height: calc(100dvh - 32px); overflow: auto; scrollbar-width: thin;
  padding: 0 16px 16px; border: 1px solid var(--flomo-border); border-radius: var(--flomo-radius);
  background: var(--flomo-bg);
}
.fl-note-reference > .fl-memo:not([data-writing=true]) { padding: 0; margin: 0; border: 0; }
.fl-note-reference > .fl-memo > :is(.fl-memo-head,.fl-more) { display: none; }
.fl-root .fl-note-reference .fl-memo-edit:not([data-keyboard]) :is(.fl-md-live, .fl-md-plain textarea) {
  max-height: min(calc(var(--flomo-memo-rows) * 1lh + 18px),max(150px,100dvh - 320px));
}
.fl-note-reference > header {
  position: sticky; top: 0; background: var(--flomo-bg); padding-block: 8px; margin-bottom: 8px;
  border-bottom: 1px solid var(--flomo-border); z-index: 1;
}
.fl-note-reference > header strong { flex: 1; font-size: 13px; color: var(--flomo-text-soft); }
@media (max-width: 1150px) {
  .fl-note-layout[data-split=true] { grid-template-columns: minmax(0,1fr); gap: 12px; }
  .fl-split-handle { display: none; }
  .fl-note-reference { grid-row: 1; position: relative; top: auto; max-height: 32dvh; padding: 0 12px 12px; }
  .fl-note-reference[data-editing=true] { max-height: 68dvh; }
  .fl-root .fl-note-reference .fl-memo-edit:not([data-keyboard]) :is(.fl-md-live, .fl-md-plain textarea) {
    max-height: min(calc(var(--flomo-memo-rows) * 1lh + 18px),max(120px,68dvh - 260px));
  }
}
@media (max-width: 720px) {
  .fl-note-tabs { margin-bottom: 12px; gap: 1px; }
  .fl-note-tabs button, .fl-picker-item button { min-height: 40px; min-width: 36px; }
  .fl-tab-strip { scrollbar-width: none; }
  .fl-tab-menu button { min-height: 40px; }
  .fl-picker-hint span, .fl-recent-keys { display: none; }
}
`
