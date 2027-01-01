// These rules belong only to a mounted table dialog, never the print reader.
export const TABLE_GRID_CSS = `
.fl-table-modal[data-expanded=true] { width: 100%; height: 100%; }
.fl-table-modal[data-expanded=true] .fl-grid-scroll { flex: 1; max-height: none; }
.fl-table-modal .fl-modal-head { gap: 12px; justify-content: start; margin-bottom: 10px; padding-right: 35px; }
.fl-table-modal .fl-modal-head small { font: 13px var(--flomo-mono); color: var(--flomo-green); overflow: hidden; text-overflow: ellipsis; }
.fl-table-modal .fl-modal-head [data-grid-toolbar] { margin-left: auto; }
.fl-table-modal [data-grid-toolbar] { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.fl-table-modal [data-grid-toolbar] > :is(select, button) {
  border: 0; background: none; font: inherit; font-size: 13px; color: var(--flomo-text);
  padding: 5px 8px; border-radius: 5px; cursor: pointer;
}
.fl-table-modal [data-grid-toolbar] select { background-color: var(--flomo-bg-sunken); }
.fl-table-modal [data-grid-toolbar] > :is(button, select):hover { background-color: var(--flomo-hover); }
.fl-table-modal [data-grid-toolbar] > button[aria-pressed=true] { background: var(--flomo-green-soft); color: var(--flomo-green); }
.fl-table-modal [data-grid-toolbar] > :disabled { opacity: .42; cursor: default; }
.fl-table-modal :is(select, button):focus-visible { outline: 2px solid var(--flomo-green); outline-offset: -1px; }
.fl-table-modal .fl-grid-scroll { margin-top: 9px; min-height: 96px; overscroll-behavior: contain; }
.fl-table-modal .fl-table-grid { border-collapse: separate; border-spacing: 0; border-left: 1px solid var(--flomo-border-strong); }
.fl-table-modal .fl-table-grid :is(th, td) { border-left: 0; border-top: 0; }
.fl-table-modal .fl-table-grid thead th { position: sticky; z-index: 3; top: 0; border-top: 1px solid var(--flomo-border-strong); }
.fl-table-modal .fl-table-grid tbody td { position: relative; vertical-align: middle; }
.fl-table-modal .fl-table-grid tbody input { scroll-margin-top: 85px; }
.fl-table-modal [data-region=true] .fl-table-cell { background: var(--flomo-green-soft); }
.fl-table-modal [data-region=true] { box-shadow: inset 0 0 0 1px var(--flomo-green-soft); }
.fl-table-modal .fl-table-cell:focus { box-shadow: inset 0 0 0 1.5px var(--flomo-green); }
.fl-table-modal .fl-table-grid .fl-table-cell[data-computed=true] { color: var(--flomo-green); font-variant-numeric: tabular-nums; }
.fl-table-modal [data-axis] {
  display: block; line-height: 22px; user-select: none; touch-action: none;
  font: 12px/22px var(--flomo-mono); text-align: center; color: var(--flomo-text-soft);
  background: var(--flomo-bg-sunken); cursor: grab;
}
.fl-table-modal [data-axis=row] { padding: 7px 0; }
.fl-table-modal [data-axis=""] { cursor: default; padding: 30px 0; font-weight: normal; }
.fl-table-modal [data-grid-toolbar] > button:has(svg) { display: inline-flex; align-items: center; margin-left: auto; }
.fl-table-modal .fl-table-grid [data-drop=true],
.fl-table-modal [data-axis]:hover { background: var(--flomo-green-soft); color: var(--flomo-green); }
.fl-table-modal [data-drop=true] .fl-table-cell { box-shadow: inset 0 -2px 0 var(--flomo-green); }
.fl-table-modal [data-fill] { position: absolute; bottom: -4px; right: -3px; width: 14px; height: 15px; z-index: 2; cursor: crosshair; touch-action: none; }
.fl-table-modal [data-fill]::after { position: absolute; content: ''; width: 8px; height: 8px; background: var(--flomo-green); border: 1px solid var(--flomo-bg); right: 2px; bottom: 3px; }
.fl-table-modal [data-grid-hints] { min-height: 2.8em; overflow-wrap: anywhere; font-size: 12px; line-height: 1.4; }
.fl-table-modal .fl-table-foot { flex-wrap: wrap; }
.fl-table-modal .fl-table-actions { margin-left: auto; }
.fl-root .fl-table-modal dialog.fl-table-data { width: min(660px, 96vw); overscroll-behavior: contain; }
.fl-table-data .fl-data-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-block: 10px; }
.fl-table-data .fl-data-row input[type=file] { max-width: 100%; min-width: 120px; }
.fl-table-data .fl-data-results {
  max-height: 31dvh; overflow: auto; border: 1px solid var(--flomo-border);
  border-radius: 8px; overscroll-behavior: contain; margin-top: 8px;
}
.fl-data-results table { border-spacing: 0; width: 100%; }
.fl-data-results th, .fl-data-results td {
  text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  max-width: 260px; padding: 4px 8px; border-bottom: 1px solid var(--flomo-border);
}
.fl-data-results th { background: var(--flomo-bg-sunken); position: sticky; top: 0; }
.fl-data-results tr:hover { background: var(--flomo-hover); }
.fl-table-data small { color: var(--flomo-text-soft); }
@media (max-width: 560px) {
  .fl-modal-overlay:has(> .fl-table-modal) { padding: 8px; }
  .fl-table-modal.fl-modal { padding: 10px; }
  .fl-table-modal [data-grid-toolbar] > :is(select, button) { padding: 7px 6px; }
  .fl-table-modal .fl-table-cell { font-size: 16px; }
  .fl-table-modal .fl-table-foot { margin-top: 6px; }
  .fl-table-modal .fl-table-add { padding: 6px; }
  .fl-table-modal .fl-table-actions .fl-button { padding: 7px 10px; }
  .fl-table-modal .fl-modal-head { gap: 5px; padding-right: 0; }
  .fl-table-modal .fl-modal-head > span:nth-child(2) { display: none; }
  .fl-table-modal [data-grid-toolbar][role=group] {
    flex-wrap: nowrap; overflow-x: auto; scrollbar-width: thin; flex-shrink: 0;
  }
  .fl-table-modal [data-grid-toolbar][role=group] > * { flex: none; }
  .fl-root dialog.fl-table-data :is(input,select) { font-size: 16px; }
}
`
