export const MEDIA_CSS = `
.fl-code[data-numbers=true] code { display: block; position: relative; padding-left: 4.5em; counter-reset: fl-code-line; }
.fl-code [data-code-line] { counter-increment: fl-code-line; }
.fl-code [data-code-line]:empty::after { content: "\\200b"; }
.fl-code [data-code-line]::before {
  content: counter(fl-code-line); position: absolute; left: 0; width: 3.25em; text-align: right;
  border-right: 1px solid var(--flomo-border-strong); padding-right: .6em;
  color: var(--flomo-text-faint); user-select: none; font-variant-numeric: tabular-nums;
}
.fl-root dialog.fl-media-tool { width: min(700px, 94vw); overscroll-behavior: contain; }
.fl-media-tool > header, .fl-media-tool > footer, .fl-media-tool .fl-media-options {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-block: 10px;
}
.fl-media-tool .fl-media-options label { flex: 1 1 140px; }
.fl-root dialog.fl-media-tool footer button:last-child { background: var(--flomo-accent); color: var(--flomo-on-accent); }
.fl-media-tool small { color: var(--flomo-text-soft); overflow-wrap: anywhere; }
.fl-root dialog.fl-media-tool textarea {
  display: block; resize: vertical; white-space: pre; overflow: auto; width: 100%;
  height: 38dvh; max-height: 60dvh; min-height: 100px; padding: 12px;
  tab-size: 2; font: 14px/1.65 var(--flomo-mono); background: var(--flomo-bg-sunken);
  color: var(--flomo-text); border: 1px solid var(--flomo-border); border-radius: 8px;
}
.fl-root dialog.fl-media-tool :is(textarea,input,button,select):focus-visible {
  outline: 2px solid var(--flomo-green); outline-offset: 1px;
}
.fl-media-tool .fl-media-items { overflow: auto; max-height: 34dvh; margin-block: 12px; overscroll-behavior: contain; }
.fl-root .fl-media-tool .fl-media-items label { justify-content: flex-start; cursor: pointer; min-height: 36px; margin: 0; padding: 6px; }
.fl-root .fl-media-tool .fl-media-items label:hover { background: var(--flomo-hover); }
.fl-root .fl-media-tool .fl-media-items input { flex: none; accent-color: var(--flomo-green); }
.fl-media-tool .fl-media-items span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; flex: 1; }
.fl-media-tool .fl-media-items .fl-batch-thumb {
  flex: 0 0 44px; height: 36px; display: grid; place-items: center; border-radius: 5px;
  background: var(--flomo-bg-sunken); color: var(--flomo-text-soft);
}
.fl-media-tool .fl-batch-thumb img { width: 44px; height: 36px; object-fit: contain; }
.fl-media-tool .fl-media-items small { flex: none; }
.fl-root .fl-media-tool input[type=file] { width: 100%; }
@media (max-width: 720px) {
  .fl-root dialog.fl-media-tool { padding: 12px; }
  .fl-root dialog.fl-media-tool :is(textarea,select,input) { font-size: 16px; }
  .fl-root .fl-media-tool button { min-height: 38px; }
}
`
