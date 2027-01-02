export const EDITOR_CSS = `
/* Skip layout and painting for distant rows, retaining measured heights on return. */
.fl-md-live[data-long] > .fl-md-row {
  content-visibility: auto; contain-intrinsic-size: auto 42px; overflow-clip-margin: 26px;
}
.fl-md-live[data-long] > .fl-md-row:focus-within { content-visibility: visible; }
/* The reading card enlarges its body text. Match the editor's textarea
   metrics for both the placeholder and the rows that replace it. */
.fl-md-live[data-long] .fl-md-row, .fl-md-run .fl-md-spacer {
  font-size: inherit; line-height: inherit; min-height: 1lh;
}
.fl-md-spacer { visibility: hidden; }
/* Avoid the inline-flex baseline gap so a virtualized task takes exactly
   one line or the button height, whichever is taller. */
.fl-md-run .fl-md-list .fl-task { vertical-align: top; }
.fl-editor-actions { gap: 4px; }
.fl-editor-actions[data-expanded=false] > :not(.fl-view-switch, .fl-jump, .fl-edit-more, .fl-writing-toggle,
  [aria-label="编辑命令"], [aria-label="查找本篇"], dialog) { display: none; }
.fl-editor-actions .fl-edit-more { order: 2; min-width: 34px; }
.fl-editor-actions .fl-view-switch {
  display: flex; gap: 2px; background: var(--flomo-bg-sunken); border-radius: 8px; padding: 2px;
}
.fl-editor-actions .fl-view-switch button { height: 28px; padding: 0 9px; font-size: 12px; }
.fl-editor-mode .fl-view-switch button[aria-pressed=true] {
  color: var(--flomo-green); font-weight: 600; background: var(--flomo-bg); box-shadow: 0 1px 3px #0001;
}
.fl-root :is(.fl-edit-dialog,.fl-editor-actions,.fl-block-menu,.fl-md-selection) :is(button,textarea,input,select):focus-visible {
  outline: 2px solid var(--flomo-green); outline-offset: 1px;
}
.fl-md-selection { flex-wrap: wrap; width: max-content; max-width: min(100%, 352px); }
.fl-active-grip {
  position: absolute; left: 0; padding: 0; display: none; width: 24px; height: 30px;
  color: var(--flomo-green); background: transparent; border: none; cursor: pointer;
}
.fl-root .fl-memo-edit .fl-md-live[data-center=true] { padding-block: var(--typewriter-pad, 0); }
.fl-memo-edit-bar {
  display: grid; grid-template-columns: minmax(0,1fr) auto auto; grid-template-rows: auto auto;
  gap: 5px 10px; align-items: center;
}
.fl-memo-edit-bar .fl-composer-tools { grid-column: 1 / -1; grid-row: 1; }
.fl-memo-edit-bar .fl-draft-status { grid-column: 1; grid-row: 2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fl-memo-edit-bar .fl-edit-count { grid-column: 2; grid-row: 2; white-space: nowrap; }
.fl-memo-edit-bar .fl-memo-edit-actions { grid-column: 3; grid-row: 2; align-items: center; }
.fl-memo-edit-actions .fl-attach-error { max-width: 12em; }
.fl-reading-body .fl-card-lg { padding: 0; border: 0; }
.fl-reading-body .fl-memo { border-color: var(--flomo-border); }
.fl-reading-body .fl-memo[data-writing=false] { padding: 14px; }
.fl-root .fl-reading-body .fl-memo-edit:not([data-keyboard]) :is(.fl-md-live, .fl-md-plain textarea) {
  max-height: min(calc(var(--flomo-memo-rows) * 1lh + 18px), max(160px, 100dvh - 290px));
}
.fl-root .fl-memo[data-writing=true] {
  position: fixed; z-index: 40; inset: 0; margin: 0; width: 100%; max-width: none; height: 100dvh; max-height: none;
  border: none; border-radius: 0; padding: max(14px,env(safe-area-inset-top)) max(14px,calc((100% - 850px) / 2));
  background: var(--flomo-bg); color: var(--flomo-text); overflow: auto; overscroll-behavior: contain;
}
.fl-root .fl-memo[data-writing=true] .fl-memo-edit:not([data-keyboard]) :is(.fl-md-live,.fl-md-plain textarea,.fl-outline-body) {
  height: max(150px, 100dvh - 225px); max-height: max(150px, 100dvh - 225px);
}
.fl-edit-dialog {
  width: min(630px, 94vw); padding: 20px; max-height: 85dvh; overflow: auto; overscroll-behavior: contain;
  background: var(--flomo-bg); color: var(--flomo-text); border: 1px solid var(--flomo-border);
  border-radius: 14px; box-shadow: 0 12px 42px #0002; font: 14px/1.65 var(--flomo-font);
}
.fl-edit-dialog::backdrop { background: var(--flomo-scrim); }
.fl-edit-dialog > header, .fl-edit-dialog > footer { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.fl-edit-dialog > header { justify-content: space-between; margin-bottom: 10px; font-size: 16px; }
.fl-edit-dialog > footer { margin-top: 16px; justify-content: flex-end; }
.fl-edit-dialog > p { color: var(--flomo-text-soft); }
.fl-edit-versions { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%,220px),1fr)); gap: 12px; }
.fl-edit-dialog pre {
  white-space: pre-wrap; overflow-wrap: anywhere; background: var(--flomo-bg-sunken); font: inherit;
  padding: 10px; margin: 6px 0; max-height: 30dvh; overflow: auto; border-radius: 8px;
}
.fl-root .fl-edit-dialog > :is(textarea,input,select) {
  width: 100%; font: inherit; padding: 8px; color: inherit; background: var(--flomo-input-bg);
  border: 1px solid var(--flomo-border-strong); border-radius: 7px; margin: 4px 0;
}
.fl-root .fl-edit-dialog > textarea { height: 56dvh; min-height: 140px; max-height: 62dvh; resize: vertical; }
.fl-chapter-list { max-height: 54dvh; overflow: auto; }
.fl-chapter-list > div { display: flex; align-items: center; gap: 2px; padding-block: 3px; border-bottom: 1px solid var(--flomo-border); }
.fl-chapter-list > [data-current=true] { background: var(--flomo-green-soft); color: var(--flomo-green); }
.fl-chapter-list button { min-width: 32px; min-height: 36px; border: none; background: transparent; font: inherit; color: inherit; cursor: pointer; }
.fl-chapter-list button:disabled { opacity: .38; cursor: default; }
.fl-chapter-list button:nth-child(2) { flex: 1; white-space: nowrap; text-align: left; text-overflow: ellipsis; overflow: hidden; }
.fl-chapter-list button:enabled:hover { color: var(--flomo-green); background: var(--flomo-hover); }

@container (max-width: 480px) {
  .fl-editor-actions { gap: 2px; }
  .fl-editor-actions[data-expanded=false] > :is(.fl-writing-toggle[aria-pressed=false], [aria-label="查找本篇"]) { display: none; }
  .fl-editor-actions .fl-view-switch button { padding: 0 6px; }
  .fl-editor-actions .fl-jump { padding: 0 4px; }
}
@media (max-width: 720px), (pointer: coarse) {
  .fl-active-grip { display: block; }
  .fl-root .fl-md-row > .fl-grip { opacity: .42; height: 32px; width: 24px; left: -24px; }
  .fl-root .fl-md-row:has(.fl-fold) > .fl-grip { left: auto; right: 0; }
  .fl-md-selection > button { height: 38px; width: 36px; }
  .fl-editor-actions > button, .fl-editor-actions .fl-jump, .fl-chapter-list button { min-height: 40px; }
  .fl-editor-actions .fl-view-switch button { min-height: 36px; }
  .fl-root .fl-edit-dialog > :is(textarea,input,select) { font-size: 16px; }
  .fl-root .fl-reading-body .fl-memo, .fl-root .fl-memo[data-writing=false] { padding: 8px; }
  .fl-root .fl-memo[data-writing=false] .fl-md-live { border-color: transparent; border-block-color: var(--flomo-border); border-radius: 0; }
  .fl-memo-edit { gap: 4px; }
  .fl-memo-edit .fl-editor-mode { margin-bottom: 2px; }
  .fl-memo-edit-bar { gap: 3px 6px; }
  .fl-memo-edit-actions { gap: 4px; }
  .fl-memo-edit-actions .fl-button { min-height: 40px; padding: 7px 12px; }
  .fl-memo-edit-bar .fl-edit-count, .fl-memo-edit-bar .fl-draft-status { font-size: 11px; }
  .fl-edit-dialog { padding: 14px; }
}
`
