export const TOOLBAR_CSS = `
/* Popovers are siblings of the tool strip, so the strip can scroll independently. */
.fl-root :is(.fl-aa-menu, .fl-extra-tools) {
  position: fixed;
  z-index: 52;
  inset: auto;
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  width: max-content;
  max-width: calc(100vw - 16px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 4px;
  border: 1px solid var(--flomo-border-strong);
  border-radius: 10px;
  color: var(--flomo-text);
  background: var(--flomo-bg);
  box-shadow: 0 5px 20px rgb(18 39 30 / 14%);
}
.fl-root .fl-extra-tools[hidden] { display: none; }
.fl-root :is(.fl-composer, .fl-memo-edit):has(.fl-aa-menu, .fl-extra-tools:not([hidden])) .fl-md-selection {
  visibility: hidden;
}
.fl-root .fl-extra-tools .fl-tool, .fl-root .fl-aa-option {
  flex: none; min-width: 36px; height: 36px; border-radius: 7px; font-size: 15px;
}
.fl-root :is(.fl-tool, .fl-aa-option, .fl-tool-order button) {
  touch-action: manipulation; -webkit-tap-highlight-color: transparent;
}
.fl-root :is(.fl-tool, .fl-aa-option):is(:active, [aria-expanded=true]) {
  color: var(--flomo-green); background: var(--flomo-green-soft);
}
.fl-root :is(.fl-tool, .fl-aa-option, .fl-tool-order button, .fl-tool-order summary):focus-visible {
  outline: 2px solid var(--flomo-green); outline-offset: -2px;
}
.fl-tool-order {
  border-block: 1px solid var(--flomo-border);
  font-size: 14px;
  margin: 12px 0;
}
.fl-tool-order summary { cursor: pointer; padding-block: 10px; color: var(--flomo-text); }
.fl-tool-order summary:hover { color: var(--flomo-green); }
.fl-tool-order ol { margin: 0 0 8px; padding: 0; list-style: none; }
.fl-tool-order li { display: flex; align-items: center; gap: 4px; padding: 3px 0; }
.fl-tool-order li > span:first-child { margin-right: auto; }
.fl-tool-order li > span:first-child small { display: inline-block; min-width: 2em; color: var(--flomo-text-soft); }
.fl-tool-order .fl-button { min-width: 38px; padding: 5px 8px; min-height: 34px; }
.fl-tool-order footer { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }

@media (max-width: 720px), (pointer: coarse) {
  .fl-root .fl-composer-tools {
    justify-content: space-between; flex-wrap: nowrap; width: 100%; min-width: 0;
  }
  .fl-root :is(.fl-composer-tools, .fl-extra-tools) .fl-tool, .fl-root .fl-aa-option {
    min-width: 44px; width: 44px; height: 44px; padding: 0; font-size: 16px;
  }
  .fl-root :is(.fl-composer-tools, .fl-extra-tools) .fl-tool svg { width: 18px; height: 18px; }
  .fl-root .fl-aa-wrap { flex: none; }
  .fl-tool-order .fl-button { min-width: 44px; min-height: 44px; }
}

/* One dock for the controls and the submit action. Outline tools have their
   own row in the outline component, so reserve space for the action bar. */
.fl-root :is(.fl-memo-edit, .fl-composer)[data-keyboard=true] :is(.fl-memo-edit-bar, .fl-composer-bar) {
  position: fixed; z-index: 31; left: 0; bottom: var(--flomo-kb); width: 100%; margin: 0;
  max-height: 38dvh; overflow-y: auto; overscroll-behavior: contain;
  padding: 3px max(8px, env(safe-area-inset-right)) 5px max(8px, env(safe-area-inset-left));
  background: var(--flomo-bg); border-top: 1px solid var(--flomo-border); box-shadow: 0 -4px 12px #0001;
  row-gap: 2px;
}
.fl-root [data-keyboard=true] :is(.fl-memo-edit-bar,.fl-composer-bar) .fl-composer-tools {
  position: static; width: 100%; padding: 0; border: 0; box-shadow: none;
}
.fl-root [data-keyboard=true] .fl-outline-tools {
  bottom: calc(var(--flomo-kb) + var(--flomo-dock-height, 44px));
}
.fl-root [data-keyboard=true] .fl-composer-side { width: 100%; justify-content: flex-end; }
.fl-root [data-keyboard=true] :is(.fl-composer-count,.fl-edit-count) { display: none; }
.fl-root [data-keyboard=true] :is(.fl-md-live, .fl-outline-body),
.fl-root .fl-composer[data-keyboard=true] .fl-md-workspace[data-preview] .fl-md-plain textarea {
  min-height: 0; max-height: var(--flomo-work-height);
}
.fl-root .fl-composer[data-keyboard=true] .fl-md-live { min-height: min(150px, var(--flomo-work-height)); }
`
