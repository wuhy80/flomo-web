export const WRITING_TOOLS_CSS = `
.fl-md-live ::highlight(flomo-md-matches) { background-color: color-mix(in srgb, var(--flomo-green) 26%, transparent); }
.fl-md-live ::highlight(flomo-md-current) { background-color: #edac2780; text-decoration: underline #c88514; }
.fl-md-live [data-find-row="match"] { background: var(--flomo-green-soft); }
.fl-md-live [data-find-row="current"] { background: #edac2733; box-shadow: inset 3px 0 #d49429; }
.fl-md-source [data-find-highlights] {
  position: absolute; z-index: 1; pointer-events: none; user-select: none; overflow: hidden;
  color: transparent; text-align: start;
}
.fl-md-source [data-find-highlights] mark {
  color: transparent; background: color-mix(in srgb, var(--flomo-green) 22%, transparent);
  border-radius: 2px;
}
.fl-md-source [data-find-highlights] mark[data-current] {
  background: #edac274f; outline: 1px solid #d49429;
}
.fl-root .fl-md-find .fl-day-actions { flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
.fl-root .fl-md-find .fl-day-actions small[role=status] { flex-basis: auto; font-variant-numeric: tabular-nums; }
.fl-root .fl-md-find .fl-day-actions button[aria-pressed=true] {
  color: var(--flomo-green); background: var(--flomo-green-soft); box-shadow: inset 0 0 0 1px currentColor;
}
.fl-md-find .fl-match { max-height: 5lh; overflow: auto; }
.fl-root .fl-command-panel [data-command-row] { display: flex; align-items: center; }
.fl-root .fl-command-panel [data-command-row] button[aria-pressed] { width: 37px; flex: none; justify-content: center; }
.fl-root .fl-command-panel [data-command-row] button[aria-pressed=true] { color: var(--flomo-green); }
.fl-root .fl-command-panel [data-command-row] button[role=option] { min-width: 0; }
.fl-root .fl-command-panel [data-command-row] button[role=option] small { flex: none; max-width: 42%; }
.fl-root .fl-command-panel :is(header, footer) { gap: 6px; flex-wrap: wrap; }
.fl-root .fl-command-panel header:focus-within { border-color: var(--flomo-green); }
.fl-root .fl-command-panel [data-library] { padding: 8px; display: grid; gap: 6px; }
.fl-root .fl-command-panel [data-library] > div { display: flex; align-items: center; gap: 6px; }
.fl-root .fl-command-panel [data-library] > div > button:first-child { flex: 1; text-align: left; overflow-wrap: anywhere; }
.fl-root .fl-command-panel [data-library] > div > button:first-child small { display: block; }
.fl-root .fl-command-panel .fl-snippets :is(input, textarea) { font-size: 16px; }
.fl-root .fl-command-panel .fl-snippets [role=alert] { color: var(--flomo-danger); padding: 8px 16px; }
.fl-root .fl-command-panel form { margin: 0; }
.fl-root .fl-command-panel button:disabled { opacity: .45; cursor: default; }
@media (max-width: 720px) {
  .fl-root .fl-command-panel [data-command-row] button[aria-pressed] { width: 42px; min-height: 42px; }
  .fl-root .fl-command-panel button:not(.fl-button) { min-height: 38px; }
  .fl-root .fl-md-find .fl-day-actions button { min-height: 36px; }
}
`
