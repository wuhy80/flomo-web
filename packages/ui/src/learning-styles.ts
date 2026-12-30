export const learningStyles = `
.lr-root { max-width: 940px; margin: 0 auto; overflow-wrap: anywhere; container-type: inline-size; }
.lr-bar,.lr-row,.lr-actions,.lr-tabs { display:flex; flex-wrap:wrap; align-items:center; gap:10px; }
.lr-bar,.lr-row { justify-content:space-between; }
.lr-bar { margin-bottom:18px; border-bottom:1px solid var(--flomo-border-strong); }
.lr-root button { cursor:pointer; font-family:inherit; }
.lr-root button:disabled { cursor:default; }
.lr-root :where(.lr-link,.lr-tabs button,.lr-entry) { background:transparent; border:0; padding:0; color:inherit; }
.lr-tabs { gap:26px; }
.lr-root .lr-tabs button { font-size:14px; padding:10px 0 12px; border-bottom:2px solid transparent; }
.lr-tabs button[aria-pressed=true] { color:var(--flomo-green); border-bottom-color:currentColor; font-weight:600; }
.lr-root .lr-link,.lr-quiz summary { color:var(--flomo-green); font-size:14px; padding:6px 0; }
.lr-root .lr-link:hover,.lr-quiz summary:hover { text-decoration:underline; }
.lr-cover,.lr-panel,.lr-paper,.lr-inbox {
  margin:0 0 16px; padding:26px 30px; border:1px solid var(--flomo-border);
  border-radius:14px; background:var(--flomo-bg);
}
.lr-cover {
  position:relative; isolation:isolate; overflow:hidden; padding:36px;
  background:linear-gradient(110deg,#eef6ef,#e4f0e9); color:#20483d; border-color:#ddece1;
}
.lr-art { position:absolute; width:30%; right:3%; top:3%; color:#36765e; z-index:-1; }
.lr-cover h2,.lr-paper h2 { font:700 clamp(23px,4cqw,34px)/1.4 Georgia,"Songti SC",SimSun,serif; margin:14px 0; text-wrap:balance; }
.lr-cover>p { max-width:62%; margin-bottom:22px; font-size:15px; line-height:1.9; }
.lr-cover .lr-inbox { background:transparent; border:0; padding:0; margin:0; color:#43645b; }
.lr-cover .lr-inbox p { font-size:13px; max-width:78%; color:inherit; }
.lr-cover .lr-inbox p:last-child { margin:8px 0 0; }
.lr-root .lr-inbox a.lr-link { font-size:12px; text-decoration:none; color:inherit; }
.lr-root .lr-inbox a.lr-link:hover { text-decoration:underline; }
.lr-cover .lr-inbox h3 { display:none; }
.lr-meta,.lr-row,.lr-entry span,.lr-status { font-size:13px; color:var(--flomo-text-soft); line-height:1.6; }
.lr-meta { color:var(--flomo-green); font-weight:600; letter-spacing:.05em; }
.lr-panel h3,.lr-inbox h3,.lr-quiz h3 { font-size:17px; margin:0; color:var(--flomo-text); }
.lr-sample h3 { margin:12px 0 0; font-size:21px; }
.lr-panel p,.lr-inbox p,.lr-quiz p { font-size:14px; line-height:1.85; margin:10px 0; color:color-mix(in srgb,var(--flomo-text),var(--flomo-bg) 24%); }
.lr-inbox code { font-family:var(--flomo-mono); }
.lr-inbox>.lr-actions { margin:15px 0 0; }
.lr-hints,.lr-recap,.lr-quiz { margin-top:20px; border-top:1px solid var(--flomo-border-strong); padding-top:20px; }
.lr-hints h4 { margin:0; }
.lr-status { margin:-4px 0 14px; color:var(--flomo-text); }
.lr-paper { padding:clamp(20px,6cqw,56px) clamp(20px,8cqw,76px); }
.lr-paper .lr-row { padding-bottom:20px; margin-bottom:26px; border-bottom:1px solid var(--flomo-border); }
.lr-paper .fl-memo-body { font-size:16px; line-height:1.95; }
.lr-paper .fl-memo-body .fl-md-h { margin:1.6em 0 .6em; font-size:19px; }
.lr-paper .fl-memo-body .fl-quote { background:var(--flomo-bg-sunken); color:inherit; padding:14px 18px; border-left:3px solid #84b79e; }
.lr-paper .fl-memo-body a { font-size:14px; }
.lr-paper .fl-memo-body img.fl-md-img { width:auto; max-width:100%; max-height:none; border-radius:10px; margin:18px auto 6px; }
.lr-paper .fl-memo-body .fl-para:has(.fl-md-img) + .fl-para { color:var(--flomo-text-soft); font-size:13px; line-height:1.7; margin-bottom:22px; }
.lr-question { margin:22px 0; line-height:1.75; }
.lr-question textarea,.lr-root input[type=search] { font:inherit; font-size:14px; padding:10px 12px; border:1px solid var(--flomo-border-strong); background:var(--flomo-bg-sunken); color:inherit; border-radius:7px; }
.lr-question textarea { margin-top:9px; display:block; width:100%; resize:vertical; }
.lr-root :is(textarea,input):focus { outline:1px solid var(--flomo-green); }
.lr-root summary { cursor:pointer; line-height:1.7; }
.lr-root .lr-chip { padding:7px 12px; font-size:13px; border-radius:18px; border:1px solid var(--flomo-border-strong); background:var(--flomo-bg); color:var(--flomo-text); }
.lr-root .lr-chip[aria-pressed=true],.lr-chip:hover { background:var(--flomo-green-soft); color:var(--flomo-green); border-color:var(--flomo-green); }
.lr-map { display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:10px; margin:20px 0; }
.lr-map button { display:flex; position:relative; align-items:center; justify-content:space-between; gap:5px; background:var(--flomo-bg-sunken); border:1px solid var(--flomo-border); border-radius:8px; padding:12px 13px 19px; color:inherit; }
.lr-map button:hover,.lr-map button[aria-pressed=true] { border-color:var(--flomo-green); }
.lr-map button span { color:var(--flomo-text-soft); font-size:12px; white-space:nowrap; }
.lr-map button i { display:block; height:3px; min-width:4px; position:absolute; bottom:0; left:0; border-radius:2px; }
.lr-root input[type=search] { min-width:130px; flex:1; }
.lr-root .lr-entry { display:grid; grid-template-columns:170px 1fr 80px; width:100%; padding:17px 0; font-size:15px; text-align:left; gap:8px; }
.lr-entry:hover strong { color:var(--flomo-green); }
.lr-entry + .lr-entry { border-top:1px solid var(--flomo-border); }
.lr-entry span:last-child { text-align:right; }
.lr-pages { justify-content:center; margin-top:16px; font-size:13px; }
.lr-root .lr-back { margin-bottom:12px; }
.lr-recap strong { color:var(--flomo-text); font-size:16px; }
@container (max-width: 600px) {
  .lr-tabs { gap:16px; }
  .lr-tabs button,.lr-bar .lr-link { font-size:13px; }
  .lr-panel,.lr-paper,.lr-cover,.lr-inbox { padding:20px 16px; }
  .lr-cover h2 { max-width:65%; }
  .lr-art { top:20px; width:31%; right:2%; }
  .lr-cover>p,.lr-cover .lr-inbox p { max-width:none; }
  .lr-root .lr-entry { grid-template-columns:1fr auto; gap:3px; }
  .lr-entry strong { grid-row:2; grid-column:1 / -1; }
  .lr-entry span:last-child { grid-area:1 / 2; }
  .lr-paper .fl-memo-body { font-size:15px; }
  .lr-map { grid-template-columns:1fr 1fr; }
  .lr-map button { padding:10px 9px 15px; }
}
`
