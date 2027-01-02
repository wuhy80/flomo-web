/**
 * Public surface of the flomo-sim core.
 *
 * Both consumers depend on exactly this: the Vite web app, and the DSH plugin's
 * host and client halves. Keeping them on one API is what stops the two
 * surfaces from drifting apart.
 *
 * @module @flomo/core
 */

export {
  CHECK_PLAINTEXT,
  DEFAULT_ITERATIONS,
  DecryptError,
  KDF_ALGORITHM,
  base64ToBytes,
  bytesToBase64,
  createVault,
  deriveRawKey,
  importVaultKey,
  isKdfParams,
  isSealed,
  open,
  openBytes,
  randomBytes,
  rawKeyFromRecoveryCode,
  seal,
  sealBytes,
} from './crypto.ts'
export type { KdfParams, NewVault, Sealed } from './crypto.ts'

export {
  LEARNING_FORMAT, LEARNING_LIMIT, RATINGS, lessonDay, lessonMemo, parseLesson, readingOf,
  readings, recentReadings, validLessonDay, withReflection,
} from './learning.ts'
export type { Illustration, Lesson, Question, Rating, Reading, Reflection } from './learning.ts'
export { CHANNEL_FILE, parseChannel, registerReader, readerKey, decryptEdition } from './learning-delivery.ts'

export { nextTodoDate, occurrenceDate, todoLinks, sourceRow, validRepeat } from './todo-schedule.ts'
export {
  calloutHeader, codeFence, codeFenceRanges, decodeTableCell, fenceDepthAt, insideInlineSpan, isInsideFence,
  markdownLines, parseBlocks, parseListLine, proseImageSpans, proseText, quoteParts, splitTableCells, tableRowParts,
} from './blocks.ts'
export { GALLERY_END, galleryAt, standaloneImage } from './gallery.ts'
export type { Gallery } from './gallery.ts'
export type { Block, ListItem, TableAlign } from './blocks.ts'
export {
  readOutline, writeOutline, outlineText, outlineIndex, outlineItem, moveBranch, insertSibling, removeEmptyItem, deleteBranches, toggleOutlineTask,
} from './outline.ts'
export type { OutlineDocument, OutlineRow, OutlinePosition, OutlineMove } from './outline.ts'
export { addChild, selectedBranches, branchMarkdown, moveBranches } from './outline-operations.ts'
export { nodeRef, readNodeRef, addressOf, findAddress } from './node-reference.ts'
export type { NodeAddress } from './node-reference.ts'
export { findInOutline, replaceInOutline } from './outline-search.ts'
export type { OutlineMatch } from './outline-search.ts'

export { encodeTableCell, stringifyTable, tableRangeAt } from './tables.ts'
export { mapMemoImages, storedImage } from './archive.ts'
export type { ArchiveWriter } from './archive.ts'
export type { TableRange } from './tables.ts'

export { CachingTextStore, MemoryCacheArea } from './cache.ts'
export type { CacheArea, CachingStoreOptions } from './cache.ts'

export {
  GitHubConflictError,
  GitHubContentsStore,
  GitHubError,
  RECOMMENDED_MAX_BYTES,
  createPrivateRepo,
} from './github.ts'
export type {
  CreateRepoOptions,
  GitHubContentsOptions,
  GitHubDirEntry,
  GitHubFile,
  RepoAccessCheck,
} from './github.ts'

export {
  EXPORT_FORMAT,
  exportFilename,
  memosToJson,
  memosToMarkdown,
} from './export.ts'
export type { ExportPayload } from './export.ts'

export { ImportError, describeImportResult, parseMemosJson } from './import.ts'
export type { ImportResult } from './import.ts'

export { flattenTokens, imageSpans, markupOf, protectedInlineSpans, tokenizeInline } from './inline.ts'
export type { InlineToken } from './inline.ts'
export { annotationsOf, memoFragmentAtCaret, parseMemoRefs } from './mentions.ts'

export {
  backlinks,
  headingLabel,
  wikiAnchor, wikiEmbed, wikiExcerpt, wikiParagraphs,
  wikiDestination,
  wikiHeadings,
  matchesLinkTarget,
  outgoingLinks,
  parseLinks,
  resolveLinkTarget,
} from './links.ts'
export type { Backlink, OutgoingLink } from './links.ts'

export { indexBody, needsIndex, acceptIndex, memoHeadings, searchBody } from './memo-index.ts'
export type { IndexedBody } from './memo-index.ts'
export { compileMemoSearch, dailyReview, DEFAULT_REVIEW_SCOPE, pickRandom, randomWalk, searchMemos } from './search.ts'
export type { ReviewScope } from './search.ts'
export type { MemoSearch, SearchQuery } from './search.ts'

export {
  corpusStats,
  heatmap,
  streak,
} from './stats.ts'
export type { CorpusStats } from './stats.ts'

export {
  COMPLETED_ARCHIVE_AFTER_DAYS,
  NEAR_DAYS,
  QUADRANTS,
  TODO_FILE,
  activeTodoCount,
  findTodo,
  flattenTodos,
  groupCompletedByDay,
  indentTodoAt,
  insertAfterTodoAt,
  insertBeforeTodoAt,
  insertTodoAt,
  moveTodoAt,
  outdentTodoAt,
  parseDateOnly,
  parseTodoDocument,
  parseTodoPlain,
  removeTodoAt,
  reorderTodoAt,
  reparentTodoAt,
  setTodoDone,
  splitTodos,
  stripCompleted,
  todoDueState,
  todoQuadrant,
  updateTodoAt,
  walkTodos,
} from './todos.ts'
export type {
  CompletedByDay,
  CompletedDayGroup,
  FlatTodo,
  TodoDocument,
  TodoDueState,
  TodoGroups,
  TodoPriority,
  TodoQuadrant,
} from './todos.ts'

export {
  hasTag,
  parseTags,
  suggestTags,
  tagFragmentAtCaret,
  tagKey,
  tagSegments,
  tagStats,
  tagTree,
  tokenizeTags,
} from './tags.ts'
export type { TagFragment, TagStat, TagToken, TagTreeNode } from './tags.ts'

export {
  absoluteDayLabel,
  clockOf,
  dayLabel,
  dayOf,
  fileStamp,
  monthOf,
  recentMonths,
} from './time.ts'

export {
  DATA_DIR,
  FlomoVault,
  HEADER_FILE,
  readVaultFiles,
  readVaultListing,
  VaultExistsError,
  VaultHeaderError,
  WrongPasswordError,
} from './vault.ts'
export {
  EXTERNAL_MEDIA_PREFIX,
  createR2MediaStore,
  isExternalMediaRef,
} from './r2.ts'
export type { ExternalMediaStore, R2Config } from './r2.ts'
export { cosConfig, createCosMediaStore, type CosConfig, type CosMediaStore } from './cos.ts'

export type {
  CreatedVault,
  LoadProgress,
  VaultChanges,
  VaultFiles,
  ReinitializedVault,
  TagAddResult,
  TagRemoveResult,
  TextStore,
} from './vault.ts'

export type {
  Memo,
  Shard,
  ShardIndex,
  ShardRef,
  Todo,
  TodoPatch,
  TodoRepeat,
  TodoSource,
  VaultHeader,
} from './types.ts'
