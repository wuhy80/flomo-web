export const NOTE_TABS_CSS = `
.fl-note-tabs, .fl-tab-strip, .fl-note-tab, .fl-picker-item, .fl-note-reference > header {
  display: flex; align-items: center; gap: 4px; min-width: 0;
}
.fl-note-tabs {
  margin: -4px 0 16px; border-bottom: 1px solid var(--flomo-border);
  color: var(--flomo-text-soft); font-size: 13px;
}
.fl-tab-strip { overflow-x: auto; scrollbar-width: thin; overscroll-behavior-inline: contain; }
.fl-note-tab { max-width: min(178px,55vw); flex: none; gap: 0; border-bottom: 2px solid transparent; }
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
.fl-note-tab button:first-child, .fl-picker-item span, .fl-note-reference strong {
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.fl-note-tab button:first-child { text-align: left; padding-inline: 10px 0; }
.fl-note-tabs button:hover, .fl-picker-item:hover { background: var(--flomo-hover); color: var(--flomo-text); }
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
  display: grid; gap: 16px; grid-template-columns: minmax(0,1fr) minmax(260px,.72fr); align-items: start;
}
.fl-note-reference {
  position: sticky; top: 16px; max-height: calc(100dvh - 32px); overflow: auto; scrollbar-width: thin;
  padding: 0 16px 16px; border: 1px solid var(--flomo-border); border-radius: var(--flomo-radius);
  background: var(--flomo-bg); overflow-wrap: anywhere;
}
.fl-note-reference > header {
  position: sticky; top: 0; background: var(--flomo-bg); padding-block: 8px; margin-bottom: 8px;
  border-bottom: 1px solid var(--flomo-border); z-index: 1;
}
.fl-note-reference strong { flex: 1; font-size: 13px; color: var(--flomo-text-soft); }
@media (max-width: 1150px) {
  .fl-note-layout[data-split=true] { grid-template-columns: minmax(0,1fr); gap: 12px; }
  .fl-note-reference { grid-row: 1; position: relative; top: auto; max-height: 32dvh; padding: 0 12px 12px; }
}
@media (max-width: 720px) {
  .fl-note-tabs { margin-bottom: 12px; }
  .fl-note-tabs button, .fl-picker-item button { min-height: 40px; min-width: 36px; }
  .fl-tab-strip { scrollbar-width: none; }
  .fl-picker-hint span, .fl-recent-keys { display: none; }
}
`
