export const LINK_TOOLS_CSS = `
.fl-link-tools { margin: 20px 0 12px; color: var(--flomo-text); font-size: 14px; overflow-wrap: anywhere; }
.fl-link-tools .fl-link-toggle {
  display: flex; align-items: center; gap: 5px; padding: 8px 0; cursor: pointer;
  background: transparent; border: 0; color: var(--flomo-text-soft); font: inherit; font-weight: 600;
}
.fl-link-tools .fl-link-toggle[aria-expanded=true] svg { transform: rotate(90deg); }
.fl-link-tools .fl-link-toggle:is(:hover, :focus-visible) { color: var(--flomo-green); }
.fl-link-tools .fl-link-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.fl-link-tools .fl-link-actions button {
  border: 1px solid var(--flomo-border); background: var(--flomo-bg); color: inherit;
  padding: 6px 10px; font: inherit; border-radius: var(--flomo-radius-sm); cursor: pointer;
}
.fl-link-tools .fl-link-actions button:disabled { opacity: .55; cursor: default; }
.fl-link-tools .fl-link-actions button:enabled:hover { background: var(--flomo-hover); }
.fl-link-tools .fl-link-actions button[aria-pressed=true] { border-color: var(--flomo-green); color: var(--flomo-green); }
.fl-link-tools .fl-link-actions input { flex: 1; min-width: 9em; padding: 7px 9px; font: inherit; color: inherit;
  background: var(--flomo-bg); border-radius: var(--flomo-radius-sm); border: 1px solid var(--flomo-border-strong); }
.fl-link-tools :is(p,small) { font-size: 13px; color: var(--flomo-text-soft); }
.fl-link-tools p { margin: 8px 0; }
.fl-link-tools [role=alert] { color: var(--flomo-warn-text); }
.fl-link-tools .fl-link-hit { padding: 10px 0; border-bottom: 1px solid var(--flomo-border); }
.fl-link-tools .fl-link-hit strong, .fl-link-tools .fl-link-hit small { display: block; }
.fl-link-tools .fl-link-hit mark { background: var(--flomo-highlight); color: var(--flomo-highlight-text); }
.fl-link-tools .fl-link-hit code { white-space: pre-wrap; font-size: 13px; }
.fl-link-tools .fl-link-hit label { display: flex; align-items: baseline; gap: 8px; cursor: pointer; }
.fl-link-tools .fl-link-hit input { accent-color: var(--flomo-accent); }
.fl-link-tools .fl-link-review { display: grid; gap: 2px; max-height: 44dvh; overflow: auto; overscroll-behavior: contain; }
@media (max-width: 720px), (pointer: coarse) {
  .fl-link-tools .fl-link-actions button, .fl-link-tools .fl-link-toggle { min-height: 40px; }
  .fl-link-tools .fl-link-actions input { font-size: 16px; }
}
`
