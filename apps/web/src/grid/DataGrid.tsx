// SPDX-License-Identifier: AGPL-3.0-or-later

import { useVirtualizer } from '@tanstack/react-virtual'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { CSSProperties } from 'react'
import type { GridRowSlot, GridViewportModel } from '@assay/grid'
import type { CellValue, OverlayState, RowId } from '@assay/domain'
import { NULL_VALUE, parseRowId } from '@assay/domain'
import { formatCell } from './format'
import { CELL_COPY_ANNOUNCEMENTS, composeCellCopyText, isCellCopyShortcut } from './copy-cell'
import { nestedActionLabel, nestedActionVerb } from '../sql/nested-actions'
import type { NestedAction } from '../sql/nested-actions'
import { parseDuckDbType } from '../schema/parseType'
import { cellEditDraft, cellEditorKind, validateCellInput } from '../edit/typed-input'
import { nextSortSpec } from './query-state'

/** Fixed row height for the DOM renderer (ADR 0022: renderer is replaceable). */
export const GRID_ROW_HEIGHT_PX = 28
/** Extra DOM rows rendered beyond the viewport so scrolling stays ahead of paint. */
const VIRTUALIZER_OVERSCAN_ROWS = 6
/**
 * ug-11 (UG-12): the leading row-number gutter's fixed track. It is the FIRST
 * track of the header row and of every body row, in both sizing regimes, so a
 * horizontal pan can never pull a number out of its column.
 */
export const GRID_ROW_NUMBER_TRACK = '2.75rem'

interface DataGridProps {
  model: GridViewportModel
  /**
   * m3-3 record inspector affordance: called with the row index when the user
   * clicks a row or presses Enter on a focused row (with no cell selected for
   * editing). Omitted = rows are inert (plain render surface). The grid emits
   * the gesture for ANY rendered row, ready or not — declining non-ready rows
   * is the record inspector's job.
   */
  onOpenRecord?: (rowIndex: number) => void
  /**
   * m3-5: called when a nested column header's one-click affordance is
   * activated (STRUCT header → flatten, LIST header → explode).
   */
  onNestedAction: (action: NestedAction) => void
  /**
   * m4-3: the folded overlay state. Non-null enables the editing affordances
   * (cell editors, dirty markers, row delete); null keeps the grid read-only
   * (the pre-m4-3 render surface).
   */
  overlayState?: OverlayState | null
  /**
   * m4-3 commit path. The grid emits a logical `RowId` (from the model's
   * opaque key channel) plus the column name and typed value; the app turns
   * it into a `cell-set` op. The grid never mutates data itself (ADR 0012).
   */
  onCommitCell?: (rowId: RowId, column: string, value: CellValue) => void
  /** m4-3 row-delete affordance; emits the row's logical id. */
  onDeleteRow?: (rowId: RowId) => void
  /**
   * q-3: report a client-side edit rejection to the app's single polite
   * live region. The grid keeps its own visible `grid-edit-error` text; the
   * callback mirrors the (value-free) reason into one `aria-live="polite"`
   * region so commit success and rejection share the documented contract.
   */
  onEditAnnounce?: (message: string) => void
  /**
   * m5-3 jump-to-row request: scroll this effective row index into view
   * (align `start`, so the target position is deterministic). `seq` makes
   * repeated requests for the SAME row re-fire; `null` is idle. The request
   * is an immediate gesture — it is not tracked or re-applied across data
   * epochs (a later overlay change can move the row; re-validating
   * refreshes the report's targets). ug-12: an interactive grid also lands
   * its roving tab stop and DOM focus on that row.
   */
  scrollRequest?: { readonly rowIndex: number; readonly seq: number } | null
  /**
   * ug-19 (UG-19): the combined in-flight query epoch owned by the host
   * (`'filtering'` when a filter apply is in flight, `'sorting'` when only a
   * sort is). The grid exposes it as `aria-busy="true"` on the role=grid
   * element plus one polite footer status (`Filtering…` wins over `Sorting…`
   * while both are in flight). Omitted by the read-only pipeline preview, so
   * that surface carries no busy UI at all. Copy is value-free (ADR 0025).
   */
  queryBusy?: GridQueryBusy | null
  /**
   * ug-19 (UG-19): report this grid instance's OWN header-sort epoch
   * transition (`true` on the first in-flight sort, `false` once the last one
   * settles — success or failure). Optional: the pipeline node preview wires
   * no host query state, so it reports nothing.
   */
  onSortBusyChange?: (busy: boolean) => void
  /**
   * ug-19 (UG-19): the host's monotonic overlay revision, captured by a queued
   * edit gesture so a commit/undo/redo/history move cannot open the editor on
   * a renumbered logical row. Every overlay change calls `model.refresh()`,
   * and the provider orders by the EDITED values, so an overlay bump can
   * reorder rows while the structural epoch (schema/sort/filters/count) is
   * unchanged. Optional for non-editing/preview mounts (default `0`).
   */
  overlayRevision?: number
  /**
   * WF-06 (S-A2-1 / IC-01): the App-owned editor-state authority. Written
   * SYNCHRONOUSLY at every editor transition — inside the existing handlers,
   * never in an effect — so the host's ready-state gesture gate can ask "is an
   * editor open?" without waiting for a render and without depending on blur
   * semantics (the boolean editor has no blur handler at all). Reporting only:
   * the grid never reads it back, and editing/commit/cancel behaviour is
   * unchanged. Optional: the pipeline preview mounts the renderer without a
   * host.
   */
  editorStateRef?: { current: EditorReportState }
  /**
   * WF-06 (IC-01): render-only mirror notification, fired at the same writes
   * as `editorStateRef` but ONLY when the reported state actually changes
   * (closed → open/valid → open/invalid → closed), so typing in a cell never
   * re-renders the host. It exists so the host can clear its C13 draft notice
   * when the editor closes — a ref write alone cannot do that. Never authority.
   */
  onEditorStateChange?: (state: EditorReportState) => void
}

/** WF-06 (IC-01): what the grid reports about the single open cell editor. */
export interface EditorReportState {
  readonly open: boolean
  readonly invalid: boolean
}

/** The in-flight query epoch a host reports to the grid (ug-19). */
export type GridQueryBusy = 'sorting' | 'filtering'

/**
 * ug-19 (UG-19): the visible, value-free notice shown when a queued edit
 * gesture's row settles `error` instead of `ready` — the gesture is dropped
 * rather than opening an editor on a row that could not be loaded.
 */
const EDIT_ROW_UNLOADED_NOTICE = 'That row could not be loaded, so the edit did not open.'

/**
 * ug-19 (UG-19): one queued edit gesture from a still-loading row (double-
 * click or Enter on its cell stores this; no editor opens yet). It mirrors the
 * uxc-2 record-inspector pending gesture: the structural epoch and overlay
 * revision the user clicked under are captured so a later sort/filter/schema/
 * count/overlay change can never open the editor on a DIFFERENT logical row at
 * the same position, and `seq` makes a newer gesture replace the older one.
 */
interface PendingEditGesture {
  /** The model the gesture was made on (a new dataset never inherits it). */
  readonly model: GridViewportModel
  readonly rowIndex: number
  readonly columnIndex: number
  readonly seq: number
  /** The structural epoch identity captured at gesture time. */
  readonly epoch: string
  /** The host's overlay revision captured at gesture time. */
  readonly overlayRevision: number
  /**
   * The row's logical key when the slot supplied one. A `loading` slot has no
   * key channel today, so this is usually `null`; when a provider DOES supply
   * one it must still match at open time (never a different logical row).
   */
  readonly rowKey: RowId | null
}

/**
 * ug-19 (UG-19): the structural epoch a queued edit gesture is judged
 * against — schema, sort, filters and row count. This is only half of the
 * record inspector's freshness predicate: `RecordContext` also compares the
 * overlay revision and the row key, which is why `PendingEditGesture` carries
 * both separately. Any structural change starts a fresh data epoch that
 * renumbers rows, so the gesture is dropped instead of opening on whatever
 * record now sits at the captured position.
 */
function editGestureEpoch(model: GridViewportModel): string {
  const sort = model.sort
  return JSON.stringify({
    schema: (model.schema ?? []).map((column) => `${column.name}\t${column.type}`),
    sort: sort === null ? null : `${sort.column}\t${sort.direction}`,
    filters: model.filters.map((filter) => `${filter.column}\t${filter.predicate}`),
    totalRows: model.totalRows ?? 0,
  })
}

/** The logical key a slot carries, if its provider supplied the identity channel. */
function slotRowKey(slot: GridRowSlot): RowId | null {
  if (!('key' in slot)) return null
  const key: unknown = slot.key
  return typeof key === 'string' ? (key as RowId) : null
}

/**
 * One in-progress edit: the cell's **logical row identity** (captured at
 * `beginEdit`, never the live position), the column, the raw editor draft,
 * and its initial state. Keying on the logical id is the AR-W1 fix: an
 * accepted sort/filter starts a fresh data epoch and renumbers rows, and a
 * commit must land on the record the user began editing — never on whatever
 * record the old position now holds (ADR 0011).
 */
interface EditingCell {
  readonly rowKey: RowId
  readonly columnIndex: number
  readonly draft: string
  /**
   * The draft the editor opened with (m4-4 temporal-dirty guard): an
   * unchanged draft for a cell that already had a value means "cancel", not
   * "commit a no-op" — double-click + Enter on a DATE/TIMESTAMP/TIME cell
   * must not manufacture a spurious dirty edit.
   */
  readonly initialDraft: string
  /**
   * Whether the cell was NULL when the editor opened. A NULL cell opens with
   * an empty draft, but committing empty text there is a *real* value change
   * (empty string ≠ NULL), so the unchanged-draft cancel never applies to it.
   */
  readonly initialNull: boolean
}

/**
 * The virtualized DOM grid (TanStack Virtual) over the headless viewport
 * model. DOM nodes are bounded by viewport + overscan regardless of dataset
 * size; the model owns fetching, caching, and placeholder semantics. The
 * footer exposes the model's request counters — the observable form of the
 * "never materializes the dataset" guarantee (ADR 0003).
 *
 * m2-3: each column header carries a sort toggle cycling asc → desc →
 * cleared, wired to `model.setSort` (the pure cycle lives in `query-state`).
 *
 * m3-5: every NESTED column header carries one action button mirroring the
 * column's type (STRUCT → flatten, LIST → explode).
 *
 * m4-3 — editing:
 * - **Open**: double-click a cell, or focus a cell (click) and press Enter.
 *   The editor is only offered for non-nested columns; row Enter with no
 *   focused cell keeps opening the record inspector (m3-3).
 * - **Commit**: Enter (or blur) validates the draft against the parsed
 *   column type and emits a typed `CellValue`; Escape cancels and leaves the
 *   overlay untouched. An unchanged draft on a cell that already had a value
 *   is a **cancel** too (m4-4 carry-over: double-click + Enter on a temporal
 *   cell must not manufacture a spurious dirty edit); a NULL cell's empty
 *   draft still commits, because empty text is a real value distinct from
 *   NULL. A rejected draft renders a readable `role="alert"` message and
 *   keeps the editor open — state never changes on rejection.
 * - **NULL**: a dedicated NULL button commits `{ kind: 'null' }`; NULL cells
 *   render as a distinct `NULL` marker (`data-null`), never as an empty
 *   string, an unset editor, or an error.
 * - **Dirty**: an edited cell/row carries `data-dirty="true"`; inserted rows
 *   carry `data-inserted="true"`. After undoing every edit the grid is clean
 *   again (the state is a pure fold of the history cursor).
 * - **Delete**: a per-row trailing affordance emits the row's logical id.
 *
 * ug-4 (UG-9/UG-33): this grammar is user-visible, not comment-only — the
 * footer carries the standing editing hint (the grid role's accessible
 * description) and a `Keyboard` disclosure listing exactly these keys. Both
 * are capability-gated per instance: the hint and the Edit group need
 * `editingEnabled`, Inspect needs `onOpenRecord`, Navigate needs `interactive`,
 * so the read-only pipeline node preview gets neither and claims nothing it
 * cannot do.
 *
 * Text-only rendering throughout (ADR 0007 spirit; no `dangerouslySetInnerHTML`).
 */
export function DataGrid({
  model,
  onOpenRecord,
  onNestedAction,
  overlayState = null,
  onCommitCell,
  onDeleteRow,
  onEditAnnounce,
  scrollRequest = null,
  queryBusy = null,
  onSortBusyChange,
  overlayRevision = 0,
  editorStateRef,
  onEditorStateChange,
}: DataGridProps) {
  const modelVersion = useSyncExternalStore(model.subscribe, model.getVersion)

  const schema = useMemo(() => model.schema ?? [], [model.schema])
  const totalRows = model.totalRows ?? 0
  /**
   * q-1: parse each column's DuckDB type once per schema, not once per cell
   * per render. This array drives the header nested-actions, the editor kind
   * for every rendered cell, typed input validation, and cell formatting
   * (decimal/object paths) — all of which previously re-parsed `column.type`
   * on every render. The parsed trees are readonly and shared with the
   * memoized parser cache.
   *
   * `schema` must have a stable identity for this memo (and `headerActions`)
   * to hold: the raw `model.schema ?? []` allocated a fresh fallback array on
   * every render while the model was still loading, invalidating both caches
   * until the first load landed. `model.schema` is a stable readonly array
   * between loads/epochs, so memoizing the null-coalesce fixes the churn
   * without a behavior change (f-3).
   */
  const parsedColumnTypes = useMemo(
    () => schema.map((column) => parseDuckDbType(column.type)),
    [schema],
  )
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [commandError, setCommandError] = useState<string | null>(null)
  const [editing, setEditing] = useState<EditingCell | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  /**
   * Column index the keyboard navigation should carry (the last focused cell),
   * mirrored into a ref because it is an imperative value with no render
   * consumer. It is written synchronously wherever focus moves so an arrow
   * sequence is not coupled to when React commits a focus-triggered render.
   *
   * uxc-1: `onKeyDown` must not rely on this ref alone for Enter. Under load
   * the browser can apply DOM focus to a cell (and dispatch the next keydown)
   * before React has processed the focus event that would write this ref, so
   * Enter resolves its target column from the event's own DOM target instead
   * (see the `onKeyDown` comment). The ref stays the synchronously committed
   * keyboard intent for navigation.
   */
  const focusedColumnRef = useRef<number | null>(null)
  /**
   * S5 roving-tabindex anchor: the effective row index that owns the grid's
   * single `tabIndex=0`. `null` means "not yet entered" and the first
   * rendered row carries the tab stop, so Tab always has an entry point.
   */
  const [focusedRow, setFocusedRow] = useState<number | null>(null)
  /**
   * S5: a parked focus move for a row the virtualizer has not rendered yet.
   * Arrow navigation can target a row outside the current window; the focus
   * effect completes the move once that row exists and then clears this.
   */
  const [focusRequest, setFocusRequest] = useState<{
    readonly rowIndex: number
    readonly columnIndex: number | null
  } | null>(null)
  /**
   * AR-W2: the last `scrollRequest.seq` actually consumed. The jump effect
   * also re-runs on `totalRows` changes (filters/insert/delete); without this
   * guard a consumed request would re-scroll the grid to a now-stale index,
   * contradicting the prop's "immediate gesture" contract.
   */
  const consumedScrollSeq = useRef<number | null>(null)

  /**
   * WF-06 (S-A2-1 / IC-01): report the editor state at each transition.
   *
   * The ref write is the authority and happens on EVERY transition (cheap); the
   * host callback fires only when `open`/`invalid` actually changes, so a
   * keystroke's `onChange` (which only re-confirms `open:true`) never re-renders
   * the host. The latest props live in refs so the unmount cleanup below always
   * reports through the current host callback without re-running.
   */
  const lastEditorReportRef = useRef<EditorReportState>({ open: false, invalid: false })
  const editorStateTargetRef = useRef(editorStateRef)
  editorStateTargetRef.current = editorStateRef
  const onEditorStateChangeRef = useRef(onEditorStateChange)
  onEditorStateChangeRef.current = onEditorStateChange
  const reportEditorState = (next: EditorReportState): void => {
    const target = editorStateTargetRef.current
    if (target !== undefined) target.current = next
    const last = lastEditorReportRef.current
    if (last.open === next.open && last.invalid === next.invalid) return
    lastEditorReportRef.current = next
    onEditorStateChangeRef.current?.(next)
  }
  const reportEditorStateRef = useRef(reportEditorState)
  reportEditorStateRef.current = reportEditorState
  /**
   * A grid that unmounts with an editor open (a dataset replacement adopts a
   * new model, a boundary retry) must not leave the host's authority stuck at
   * `open:true` forever. Unmount is not a transition the handlers can reach, so
   * it reports closed here — still a synchronous write, never a deferred one.
   */
  useEffect(() => {
    return () => {
      reportEditorStateRef.current({ open: false, invalid: false })
    }
  }, [])

  const editingEnabled = overlayState !== null && onCommitCell !== undefined
  const rowActionsEnabled = overlayState !== null && onDeleteRow !== undefined
  /**
   * S5: the grid is a keyboard surface when it has any interaction (record
   * open and/or editing). Rows become the roving tab stops and cells become
   * programmatically focusable (`tabIndex=-1`) only in that mode; a pure
   * render surface stays out of the tab order.
   */
  const interactive = onOpenRecord !== undefined || editingEnabled
  /**
   * ug-4 (UG-9): the grid's standing editing hint is the role=grid element's
   * accessible description. The id is per-instance (`useId`) because two grids
   * can render on one page — the pipeline node preview reuses this renderer —
   * and an `aria-describedby` idref must be unique (axe `duplicate-id-aria`).
   */
  const editHintId = `grid-edit-hint-${useId()}`
  /**
   * ug-4 (UG-9/UG-33) capability gate. The footer copy is a promise about
   * THIS instance, and the pipeline node preview mounts the renderer as a
   * pure read surface (`model` + `onNestedAction` only). Advertising edit,
   * inspect or navigation there would be false: the same conditions the
   * handlers read decide the copy — `editingEnabled` (double-click/Enter/
   * Escape), `onOpenRecord` (Enter on a row) and `interactive` (arrows, Home/
   * End, Ctrl/Cmd+Home/End, the Tab stop). No capability, no copy.
   */
  const showEditHint = editingEnabled
  const showEditKeys = editingEnabled
  const showInspectKeys = onOpenRecord !== undefined
  const showNavigateKeys = interactive
  const showKeyboardHelp = showEditKeys || showInspectKeys || showNavigateKeys

  /**
   * m3-5: per-column one-click action, derived from the parsed DESCRIBE type
   * (STRUCT → flatten, LIST → explode; primitives/maps get none). Uses the
   * per-schema parsed types computed above (q-1).
   */
  const headerActions = useMemo(() => {
    const actions = new Map<string, NestedAction>()
    schema.forEach((column, index) => {
      const parsed = parsedColumnTypes[index]
      if (parsed === undefined) return
      if (parsed.kind === 'struct')
        actions.set(column.name, { kind: 'flatten', column: column.name })
      if (parsed.kind === 'list') actions.set(column.name, { kind: 'explode', column: column.name })
    })
    return actions
  }, [schema, parsedColumnTypes])

  const cycleSort = (columnName: string): void => {
    setCommandError(null)
    beginSortEpoch()
    void model
      .setSort(nextSortSpec(model.sort, columnName))
      .catch((error: unknown) => {
        setCommandError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        endSortEpoch()
      })
  }

  /**
   * ug-19 (UG-19): the header-sort epoch counter. Every click that awaits the
   * model opens one epoch; the host is told `true` when the FIRST is in flight
   * and `false` only when the LAST settles (success AND failure), so a second
   * click can never clear the busy state the first still needs. The latest
   * callback is mirrored into a ref so the promise tail and the unmount
   * cleanup never call a stale host setter.
   */
  const sortEpochsRef = useRef(0)
  const onSortBusyChangeRef = useRef(onSortBusyChange)
  onSortBusyChangeRef.current = onSortBusyChange
  const beginSortEpoch = (): void => {
    sortEpochsRef.current += 1
    if (sortEpochsRef.current === 1) onSortBusyChangeRef.current?.(true)
  }
  const endSortEpoch = (): void => {
    if (sortEpochsRef.current === 0) return
    sortEpochsRef.current -= 1
    if (sortEpochsRef.current === 0) onSortBusyChangeRef.current?.(false)
  }
  // A grid that unmounts mid-sort (dataset replaced, section closed by the
  // boundary) must not leave the host reporting a busy epoch forever.
  useEffect(() => {
    return () => {
      if (sortEpochsRef.current === 0) return
      sortEpochsRef.current = 0
      onSortBusyChangeRef.current?.(false)
    }
  }, [])

  /**
   * ug-19 (UG-19): open the inline editor for a READY slot through the existing
   * validated path (typed draft + logical row key). Only called once the
   * gesture's row really is ready — either immediately (beginEdit on a ready
   * row, the pre-ug-19 behavior) or from the pending-gesture effect below.
   */
  const openEditorOn = useCallback(
    (columnIndex: number, slot: { row: readonly unknown[]; key?: string }) => {
      if (slot.key === undefined) return
      const parsedType = parsedColumnTypes[columnIndex]
      if (parsedType === undefined) return
      const cell = slot.row[columnIndex]
      const initialDraft = cellEditDraft(cell, parsedType)
      setEditError(null)
      setEditing({
        rowKey: slot.key as RowId,
        columnIndex,
        // Temporal cells cross the engine boundary as epoch numbers; the draft
        // is formatted human-readably and engine-round-trippably (typed-input).
        draft: initialDraft,
        initialDraft,
        initialNull: cell === null || cell === undefined,
      })
      // S-A2-1: an editor is open, whatever its kind (text/number/temporal and
      // boolean alike) — the gate's G3 reads exactly this.
      reportEditorState({ open: true, invalid: false })
    },
    [parsedColumnTypes],
  )

  /**
   * ug-19 (UG-19): the single queued edit gesture, plus its monotonic `seq`.
   * A gesture on a still-loading row stores the request instead of silently
   * doing nothing; the effect below opens it once the slot is `ready`, drops
   * it visibly on an `error` settle, and any newer gesture replaces it.
   */
  const pendingEditRef = useRef<PendingEditGesture | null>(null)
  const pendingEditSeqRef = useRef(0)

  const beginEdit = (rowIndex: number, columnIndex: number): void => {
    if (!editingEnabled) return
    const column = schema[columnIndex]
    if (column === undefined) return
    const parsedType = parsedColumnTypes[columnIndex]
    if (parsedType === undefined) return
    const kind = cellEditorKind(parsedType)
    if (kind === 'unsupported') {
      // A newer gesture always wins: a rejected nested column also retires any
      // earlier queued gesture so no editor opens behind the rejection.
      pendingEditRef.current = null
      const message = `Column "${column.name}" is not editable (nested type).`
      setEditError(message)
      onEditAnnounce?.(message)
      return
    }
    const slot = model.getRow(rowIndex)
    if (slot.status === 'ready' && slot.key !== undefined) {
      // Ready rows keep the pre-ug-19 behavior exactly: open immediately, and
      // retire any older pending gesture (it must never open over this one).
      pendingEditRef.current = null
      openEditorOn(columnIndex, slot)
      return
    }
    if (slot.status !== 'loading') return
    // Still loading: queue ONE gesture. The row is captured by position plus
    // the structural epoch it was clicked under; a settle-time key (when the
    // provider supplies the identity channel) must also match. No editor, no
    // announcement yet — the footer/grid stays as it is.
    pendingEditSeqRef.current += 1
    pendingEditRef.current = {
      model,
      rowIndex,
      columnIndex,
      seq: pendingEditSeqRef.current,
      epoch: editGestureEpoch(model),
      overlayRevision,
      rowKey: slotRowKey(slot),
    }
  }

  /**
   * ug-19 (UG-19): resolve the queued gesture on every model notification —
   * the uxc-2 pending-gesture pattern applied to editing. It waits while the
   * captured slot is still `loading`, opens through the validated path once it
   * is `ready`, and drops the gesture with a visible value-free notice when
   * the slot settles `error` (or the row is no longer there to open). A
   * dataset/structural/overlay change retires the gesture instead of opening a
   * different logical row at the same position.
   */
  useEffect(() => {
    const pending = pendingEditRef.current
    if (pending === null) return
    if (pending.model !== model) {
      pendingEditRef.current = null
      return
    }
    const inRange = pending.rowIndex >= 0 && pending.rowIndex < totalRows
    const slot = inRange ? model.getRow(pending.rowIndex) : null
    if (pending.overlayRevision !== overlayRevision) {
      // An overlay commit/undo/redo/history move can reorder rows while the
      // structural epoch above stays identical (the provider orders by the
      // edited values). The captured position no longer names a row the user
      // chose, so retire silently — except a slot that actually settled
      // `error`, which keeps its existing visible notice.
      pendingEditRef.current = null
      if (slot?.status === 'error') {
        setEditError(EDIT_ROW_UNLOADED_NOTICE)
        onEditAnnounce?.(EDIT_ROW_UNLOADED_NOTICE)
      }
      return
    }
    if (pending.epoch !== editGestureEpoch(model)) {
      pendingEditRef.current = null
      return
    }
    if (slot === null) {
      pendingEditRef.current = null
      return
    }
    if (slot.status === 'loading') return
    pendingEditRef.current = null
    if (slot.status !== 'ready' || slot.key === undefined) {
      // The row can never be loaded at this position, so the gesture is
      // dropped — visibly, through the existing edit-error + polite region
      // channel, never silently.
      setEditError(EDIT_ROW_UNLOADED_NOTICE)
      onEditAnnounce?.(EDIT_ROW_UNLOADED_NOTICE)
      return
    }
    if (pending.rowKey !== null && pending.rowKey !== (slot.key as RowId)) return
    if (!editingEnabled) return
    const column = schema[pending.columnIndex]
    const parsedType = parsedColumnTypes[pending.columnIndex]
    if (column === undefined || parsedType === undefined) return
    if (cellEditorKind(parsedType) === 'unsupported') {
      const message = `Column "${column.name}" is not editable (nested type).`
      setEditError(message)
      onEditAnnounce?.(message)
      return
    }
    openEditorOn(pending.columnIndex, slot)
  }, [
    modelVersion,
    model,
    totalRows,
    overlayRevision,
    schema,
    parsedColumnTypes,
    editingEnabled,
    onEditAnnounce,
    openEditorOn,
  ])

  const cancelEdit = (): void => {
    reportEditorState({ open: false, invalid: false })
    setEditing(null)
    setEditError(null)
  }

  const commitEditValue = (value: CellValue): void => {
    if (editing === null) return
    reportEditorState({ open: false, invalid: false })
    const column = schema[editing.columnIndex]
    if (column !== undefined && onCommitCell !== undefined) {
      // The logical row id captured when the editor opened (AR-W1): a sort/
      // filter that ran while the editor was open renumbered positions, so
      // resolving the id from `rowIndex` here would target a different record.
      onCommitCell(editing.rowKey, column.name, value)
    }
    setEditing(null)
    setEditError(null)
  }

  const commitEditDraft = (): void => {
    if (editing === null) return
    const column = schema[editing.columnIndex]
    if (column === undefined) {
      cancelEdit()
      return
    }
    // Temporal/any unchanged draft on a non-NULL cell is a cancel, not a
    // commit: the editor opened with the current value, so no edit happened.
    // (A NULL cell's empty draft is *not* the current value — empty text is a
    // real value distinct from NULL — so it still commits.)
    if (!editing.initialNull && editing.draft === editing.initialDraft) {
      cancelEdit()
      return
    }
    const parsedType = parsedColumnTypes[editing.columnIndex]
    if (parsedType === undefined) {
      cancelEdit()
      return
    }
    const parsed = validateCellInput(parsedType, editing.draft)
    if (!parsed.ok) {
      // Readable rejection; overlay state is untouched and the editor stays
      // open so the user can correct the value. The reason is a value-free
      // class (justify: typed-input.test.ts), so it is also safe to announce
      // through the app's polite live region (q-3, ADR 0025).
      // S-A2-1: the refusal keeps the editor open, flagged invalid, so the gate
      // refuses replacement (G3) rather than discarding the draft.
      reportEditorState({ open: true, invalid: true })
      setEditError(parsed.reason)
      onEditAnnounce?.(parsed.reason)
      return
    }
    commitEditValue(parsed.value)
  }

  /**
   * ug-5 (UG-11): copy the focused cell's DISPLAY value — the exact string the
   * cell renders, composed through the same `formatCell` call (see
   * `copy-cell.ts`) — into the local clipboard and announce a value-free
   * result through the app's single polite live region.
   *
   * Privacy (ADR 0025): this is the app's only clipboard use. It is
   * user-initiated and local-only; the copied text is never logged, announced,
   * or telemetered, and the three messages below carry no cell value, column
   * name, or row id. An empty display value writes nothing. A missing or
   * rejecting clipboard API resolves to the failure message, so there is no
   * unhandled rejection (the app runs in browser-only composition roots).
   */
  const copyFocusedCell = (value: unknown, columnIndex: number): void => {
    const column = schema[columnIndex]
    const text = composeCellCopyText(value, column?.type, parsedColumnTypes[columnIndex] ?? null)
    if (text === null) {
      onEditAnnounce?.(CELL_COPY_ANNOUNCEMENTS.empty)
      return
    }
    const clipboard = navigator.clipboard
    if (clipboard?.writeText === undefined) {
      onEditAnnounce?.(CELL_COPY_ANNOUNCEMENTS.failed)
      return
    }
    void clipboard.writeText(text).then(
      () => {
        onEditAnnounce?.(CELL_COPY_ANNOUNCEMENTS.copied)
      },
      () => {
        onEditAnnounce?.(CELL_COPY_ANNOUNCEMENTS.failed)
      },
    )
  }

  /**
   * Measured height of the pinned header. The header now lives inside the
   * scroll element so header and body share ONE horizontal scroll context,
   * which means the virtualizer must offset for it: `scrollMargin` keeps the
   * range math and `scrollToIndex` offsets in content coordinates, and
   * `scrollPaddingStart` keeps an aligned row just below the pinned header.
   * Measuring keeps this correct across themes, zoom, and font metrics rather
   * than hardcoding a row height (ADR 0022: the renderer stays replaceable).
   *
   * uxc-5 (c): `useLayoutEffect` measures synchronously before the browser
   * paints, so the first committed frame already carries the real
   * `scrollMargin`/`scrollPaddingStart` — the virtualizer's range/scroll model
   * is correct from that first frame, and the grid paints once rather than
   * twice. It is deliberately not a paint-geometry fix: the row transform
   * subtracts the same `headerHeight` that `item.start` folds in through
   * `scrollMargin`, so the two terms cancel and rows paint in the same place
   * before and after the measure (no row-0-under-header window ever existed).
   * The app is browser-only (no SSR in this composition root), so the
   * layout-effect SSR warning does not apply.
   */
  const headerRef = useRef<HTMLDivElement | null>(null)
  const [headerHeight, setHeaderHeight] = useState(0)
  useLayoutEffect(() => {
    const element = headerRef.current
    if (element === null) return
    const measure = (): void => {
      setHeaderHeight(element.getBoundingClientRect().height)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [])

  const virtualizer = useVirtualizer({
    count: totalRows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => GRID_ROW_HEIGHT_PX,
    overscan: VIRTUALIZER_OVERSCAN_ROWS,
    scrollMargin: headerHeight,
    scrollPaddingStart: headerHeight,
  })
  const virtualItems = virtualizer.getVirtualItems()
  /**
   * WF-07 (WFD-07 option A, selected 2026-11-23): the footer's visible row
   * range. X/Y are the 1-based CURRENT-VIEW positions of the rows whose data
   * area actually intersects the scroll viewport below the sticky header —
   * never the virtualizer's window bounds.
   *
   * The difference is the whole point: `virtualItems` deliberately contains
   * `VIRTUALIZER_OVERSCAN_ROWS` extra rows on each edge that exist only to
   * keep scrolling ahead of paint. An overscan-only row is wholly outside the
   * viewport (or hidden under the sticky header), so it is filtered out here
   * and can never be named. A partly visible first/last row counts.
   *
   * The effect re-runs whenever the virtualizer re-renders its window — the
   * scroll/resize events that can change the intersecting set — and measures
   * synchronously before paint, so no intermediate frame contradicts the
   * rows the user can see. A measure that does not change the range returns
   * the previous state object, so it can never loop.
   */
  const [visibleRowRange, setVisibleRowRange] = useState<{
    readonly start: number
    readonly end: number
  } | null>(null)
  useLayoutEffect(() => {
    const container = scrollRef.current
    if (container === null) return
    const clear = (): void => {
      setVisibleRowRange((previous) => (previous === null ? previous : null))
    }
    if (virtualItems.length === 0) {
      // Nothing is rendered (empty view, or before the first layout pass), so
      // no position can be named. The label's own state table decides the copy.
      clear()
      return
    }
    const containerRect = container.getBoundingClientRect()
    if (containerRect.height <= 0) {
      // No layout to measure (e.g. a non-browser DOM): the range is unknown
      // rather than invented from the virtualizer window.
      clear()
      return
    }
    const headerRect = headerRef.current?.getBoundingClientRect() ?? null
    const visibleTop =
      headerRect !== null && headerRect.bottom > containerRect.top
        ? headerRect.bottom
        : containerRect.top + headerHeight
    let first: number | null = null
    let last: number | null = null
    container.querySelectorAll<HTMLElement>('[data-testid="grid-row"]').forEach((element) => {
      const index = Number(element.dataset['rowIndex'])
      if (!Number.isInteger(index)) return
      const rect = element.getBoundingClientRect()
      // Strict comparisons: a row whose data area touches the header bottom or
      // the viewport bottom is visible (partly visible counts); a row entirely
      // above the header or entirely below the viewport is not.
      if (rect.bottom <= visibleTop || rect.top >= containerRect.bottom) return
      if (first === null || index < first) first = index
      if (last === null || index > last) last = index
    })
    if (first === null || last === null) {
      clear()
      return
    }
    // Clamp to the known total: positions stay inside the current view even if
    // a row's box survives a count shrink for one commit.
    const start = Math.min(first + 1, totalRows)
    const end = Math.min(last + 1, totalRows)
    setVisibleRowRange((previous) =>
      previous !== null && previous.start === start && previous.end === end
        ? previous
        : { start, end },
    )
  }, [virtualItems, totalRows, headerHeight])
  /**
   * S5: exactly one row carries `tabIndex=0`. Prefer the last focused row
   * while it is rendered; otherwise the first rendered row keeps the grid
   * Tab-reachable after a scroll unmounts the remembered row.
   */
  const tabbableRowIndex =
    focusedRow !== null && virtualItems.some((item) => item.index === focusedRow)
      ? focusedRow
      : (virtualItems[0]?.index ?? 0)

  // m5-3 jump-to-row: a new scroll request scrolls the target row to the top
  // of the grid viewport AND brings it into the browser viewport (the grid
  // sits below stacked panels, and a jump the user cannot see is not a
  // jump). Out-of-range requests are ignored (the caller resolves row keys
  // against the same model, so this is a race guard, not a feature).
  //
  // ug-12 (UG-26): the jump is a FOCUS gesture too. The sample-list button
  // that fired it must not keep focus; after the scroll the target row
  // becomes the roving tab stop (`tabIndex=0`) and takes DOM focus, so the
  // next arrow key continues from the row the user was just shown. A row the
  // virtualizer has not rendered (or a non-interactive, read-only grid whose
  // rows are not focusable) simply has nothing to focus — never throw.
  useEffect(() => {
    if (scrollRequest === null) return
    // AR-W2: consume each request exactly once. The effect re-runs when
    // `totalRows` changes; a consumed request must never re-fire.
    if (consumedScrollSeq.current === scrollRequest.seq) return
    if (scrollRequest.rowIndex < 0 || scrollRequest.rowIndex >= totalRows) return
    consumedScrollSeq.current = scrollRequest.seq
    virtualizer.scrollToIndex(scrollRequest.rowIndex, { align: 'start' })
    // One rAF later the virtualizer has re-rendered the target window, so
    // the row element exists; scrolling it to the viewport center moves only
    // the ancestor scrollables (the page, if the grid is below the fold).
    const raf = requestAnimationFrame(() => {
      const element = scrollRef.current?.querySelector<HTMLElement>(
        `[data-row-index="${String(scrollRequest.rowIndex)}"]`,
      )
      element?.scrollIntoView({ block: 'center' })
      if (!interactive) return
      // The roving stop moves with DOM focus (the row's own onFocus does the
      // same); setting it here makes the tab stop correct even if the focus
      // event is not delivered (e.g. a synthetic jump in a non-browser DOM).
      setFocusedRow(scrollRequest.rowIndex)
      element?.focus()
    })
    return () => {
      cancelAnimationFrame(raf)
    }
  }, [scrollRequest, virtualizer, totalRows, interactive])

  const rangeKey =
    virtualItems.length > 0
      ? `${String(virtualItems[0].index)}:${String(virtualItems[virtualItems.length - 1].index)}`
      : ''
  useEffect(() => {
    if (rangeKey === '') return
    const separator = rangeKey.indexOf(':')
    model.observeViewport(
      Number(rangeKey.slice(0, separator)),
      Number(rangeKey.slice(separator + 1)),
    )
  }, [model, rangeKey])

  // S5: completes a roving-focus move once the target row is in the DOM.
  // Arrow navigation can target a row the virtualizer has not rendered yet,
  // so the request is retried on each `virtualItems` change and cleared after
  // the focus lands (later renders never steal focus from the pointer).
  // AR-W2 bounds discipline: if the dataset shrank past the parked index
  // (filter/delete landing between park and render), the request is dropped —
  // a positional index from a superseded row set must never steal focus when
  // a later render re-exposes that index.
  useEffect(() => {
    if (focusRequest === null) return
    if (focusRequest.rowIndex >= totalRows) {
      setFocusRequest(null)
      return
    }
    const container = scrollRef.current
    if (container === null) return
    const rowElement = container.querySelector<HTMLElement>(
      `[data-row-index="${String(focusRequest.rowIndex)}"]`,
    )
    if (rowElement === null) return
    let target: HTMLElement = rowElement
    if (focusRequest.columnIndex !== null) {
      const cells = rowElement.querySelectorAll<HTMLElement>('[data-testid="grid-cell"]')
      target = cells[focusRequest.columnIndex] ?? rowElement
    }
    target.focus()
    // `block/inline: nearest` keeps the move minimal and never jumps the page.
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    setFocusRequest(null)
  }, [focusRequest, virtualItems, totalRows])

  /**
   * S5 roving-focus movement. Only rendered rows can take DOM focus, so when
   * the target row is outside the current virtual window the request is parked
   * until the virtualizer renders it (the focus effect above re-runs on the
   * next `virtualItems` change). Cells stay `tabIndex=-1`: the row remains the
   * grid's single tab stop whether row focus or cell focus is active.
   */
  const moveGridFocus = (rowIndex: number, columnIndex: number | null): void => {
    if (totalRows === 0) return
    const targetRow = Math.max(0, Math.min(rowIndex, totalRows - 1))
    const targetColumn =
      columnIndex === null ? null : Math.max(0, Math.min(columnIndex, schema.length - 1))
    setFocusedRow(targetRow)
    focusedColumnRef.current = targetColumn
    if (!virtualItems.some((item) => item.index === targetRow)) {
      // `auto` scrolls only when the target is outside the viewport.
      virtualizer.scrollToIndex(targetRow, { align: 'auto' })
    }
    setFocusRequest({ rowIndex: targetRow, columnIndex: targetColumn })
  }

  const stats = model.stats
  // ug-11 (UG-12): the row-number gutter leads every row (header included), so
  // the visible number and the cells can never disagree about which row a cell
  // belongs to. The gutter is fixed-width, never a `1fr` track.
  const gridTemplateColumns =
    schema.length > 0
      ? `${GRID_ROW_NUMBER_TRACK} repeat(${String(schema.length)}, minmax(9rem, 1fr))${rowActionsEnabled ? ' 5rem' : ''}`
      : `${GRID_ROW_NUMBER_TRACK} 1fr`
  /**
   * Deterministic track floor shared by the header row and every body row: a
   * wide container stretches the `1fr` tracks equally, and a narrow container
   * pans exact 9rem tracks inside the scroll element — never clipping. Both
   * regimes use the identical floor (including the ug-11 gutter track), so
   * header and cells stay aligned.
   */
  const gridMinWidth =
    schema.length > 0
      ? `calc(${GRID_ROW_NUMBER_TRACK} + ${String(schema.length)} * 9rem${rowActionsEnabled ? ' + 5rem' : ''})`
      : undefined
  const rowStyle: CSSProperties = {
    display: 'grid',
    gridTemplateColumns,
    minWidth: gridMinWidth,
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
  }
  /**
   * ug-19 (UG-19): the in-flight query epoch, value-free. `Filtering…` wins
   * while both a sort and a filter are in flight (the host's combined state),
   * and the host clears the signal on every settle — success and failure.
   */
  const busyStatus: string | null =
    queryBusy === 'filtering' ? 'Filtering…' : queryBusy === 'sorting' ? 'Sorting…' : null
  /**
   * WF-07 (WFD-07 option A): the approved footer copy, exactly three strings.
   * A `null` model total is the model's documented "count not known yet" state
   * (`GridViewportModel.totalRows: number | null`); zero rows is the empty
   * view; a ready grid whose rows cannot be measured names no range rather
   * than guessing from the virtualizer window. Static text only.
   */
  const rowRangeLabel: string =
    model.totalRows === null
      ? 'Row range unavailable'
      : totalRows === 0
        ? 'No rows'
        : visibleRowRange === null
          ? 'Row range unavailable'
          : `Visible rows ${String(visibleRowRange.start)}–${String(visibleRowRange.end)} of ${String(totalRows)}`

  return (
    <div className="grid" data-testid="grid">
      {/* ux-3 (UX-7): the Grid section's heading. It sits outside the role=grid
          element, whose owned children must be rows/rowgroups. */}
      <h2 className="visually-hidden">Grid</h2>
      {/* ux-3 (UX-9): role=grid lives on the SCROLL VIEWPORT (the element that
          actually owns the rowgroups), not on the outer `.grid` container.
          The footer's `<details>` disclosure has ARIA role `group`, and axe's
          `aria-required-children` treats any non-row/rowgroup owned descendant
          of a grid as an unallowed child — so the footer must sit outside the
          grid role. The grid semantics are unchanged: the viewport's children
          are the header rowgroup + the body rowgroup. */}
      <div
        className="grid-viewport"
        data-testid="grid-viewport"
        ref={scrollRef}
        role="grid"
        aria-rowcount={totalRows + 1}
        aria-colcount={schema.length + (rowActionsEnabled ? 1 : 0) + 1}
        aria-busy={busyStatus === null ? undefined : true}
        aria-describedby={showEditHint ? editHintId : undefined}
      >
        <div className="grid-header" role="rowgroup" ref={headerRef}>
          <div
            className="grid-header-row"
            role="row"
            style={{ gridTemplateColumns, minWidth: gridMinWidth }}
          >
            {/*
             * ug-11 (UG-12): the gutter's header. Visible `#`, accessible
             * name `Row number` as real (visually hidden) text — `aria-label`
             * alone does not satisfy axe `empty-table-header` (q-3 precedent).
             * The cell is sticky at the left edge, so a horizontal pan keeps
             * the numbers and their column headers together.
             */}
            <div
              className="grid-header-cell grid-row-number grid-row-number-header"
              role="columnheader"
              data-testid="grid-row-number-header"
            >
              <span aria-hidden="true">#</span>
              <span className="visually-hidden">Row number</span>
            </div>
            {schema.map((column) => {
              const sortDirection = model.sort?.column === column.name ? model.sort.direction : null
              const sortLabel =
                sortDirection === null
                  ? `Sort by ${column.name}`
                  : `Sort by ${column.name} (currently ${sortDirection === 'asc' ? 'ascending' : 'descending'})`
              const headerAction = headerActions.get(column.name)
              const headerActionLabel =
                headerAction === undefined ? '' : nestedActionLabel(headerAction)
              return (
                <div
                  key={column.name}
                  className="grid-header-cell"
                  role="columnheader"
                  data-testid="grid-header-cell"
                  data-col-name={column.name}
                  data-col-type={column.type}
                  title={`${column.name}: ${column.type}`}
                >
                  <span className="grid-header-name" data-testid="grid-header-name">
                    {column.name}
                  </span>
                  <button
                    type="button"
                    className="grid-sort-toggle"
                    data-testid="grid-sort-toggle"
                    data-col-name={column.name}
                    data-sort={sortDirection ?? 'none'}
                    aria-label={sortLabel}
                    title={sortLabel}
                    onClick={() => {
                      cycleSort(column.name)
                    }}
                  >
                    <span aria-hidden="true">
                      {sortDirection === 'asc' ? '▲' : sortDirection === 'desc' ? '▼' : '↕'}
                    </span>
                  </button>
                  {headerAction !== undefined && (
                    <button
                      type="button"
                      className="grid-nested-action"
                      data-testid="grid-header-nested-action"
                      data-col-name={column.name}
                      data-grid-action={headerAction.kind}
                      aria-label={headerActionLabel}
                      title={headerActionLabel}
                      onClick={() => {
                        onNestedAction(headerAction)
                      }}
                    >
                      {nestedActionVerb(headerAction)}
                    </button>
                  )}
                </div>
              )
            })}
            {rowActionsEnabled && (
              <div
                className="grid-header-cell grid-actions-header"
                role="columnheader"
                data-testid="grid-actions-header"
                aria-label="Row actions"
              >
                {/*
                 * pt0-4 residue (q-3): a `columnheader` needs inner text that
                 * is visible to screen readers — `aria-label` alone does not
                 * satisfy axe `empty-table-header`. The visible header stays
                 * blank; the screen-reader text names the actions column.
                 */}
                <span className="visually-hidden">Row actions</span>
              </div>
            )}
          </div>
        </div>
        <div
          role="rowgroup"
          style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}
        >
          {virtualItems.map((item) => {
            const slot = model.getRow(item.index)
            const status = slot.status
            const rowId = status === 'ready' && slot.key !== undefined ? (slot.key as RowId) : null
            const rowEdits =
              rowId !== null && overlayState !== null
                ? (overlayState.edits.get(rowId) ?? null)
                : null
            const inserted = rowId !== null && parseRowId(rowId)?.origin === 'insert'
            const rowDirty = inserted || (rowEdits !== null && rowEdits.size > 0)
            return (
              <div
                key={item.key}
                role="row"
                aria-rowindex={item.index + 2}
                className={`grid-row grid-row-${status}${
                  onOpenRecord === undefined ? '' : ' grid-row-openable'
                }${rowDirty ? ' grid-row-dirty' : ''}`}
                data-testid="grid-row"
                data-row-index={item.index}
                data-status={status}
                data-dirty={rowDirty ? 'true' : 'false'}
                data-inserted={inserted ? 'true' : undefined}
                title={status === 'error' ? slot.message : undefined}
                tabIndex={interactive ? (item.index === tabbableRowIndex ? 0 : -1) : undefined}
                onClick={
                  onOpenRecord === undefined
                    ? undefined
                    : () => {
                        onOpenRecord(item.index)
                      }
                }
                onFocus={(event) => {
                  // Row-level focus (not a bubbled cell focus) is the roving
                  // tab stop's resting position: remember the row and drop the
                  // carried cell column so Enter keeps opening the inspector.
                  if (event.target === event.currentTarget) {
                    setFocusedRow(item.index)
                    focusedColumnRef.current = null
                  }
                }}
                onKeyDown={(event) => {
                  // uxc-1 root cause and fix. This handler used to read the
                  // `focusedColumn` state captured by the render closure. A
                  // cell's `.focus()` sets DOM focus synchronously, but the
                  // `onFocus` state commit — and the re-render that produces a
                  // fresh `onKeyDown` closure — can lag behind the very next
                  // keydown under load. Enter then saw the previous value
                  // (commonly `null`) and opened the record inspector instead
                  // of the editor, so `grid-editor-input` never appeared (the
                  // intermittent a11y-keyboard timeout). A keydown is always
                  // delivered to the element that actually owns DOM focus, so
                  // the event target is the committed truth: resolve the
                  // target column from the focused cell's `data-col-index`, and
                  // treat a row-targeted keydown as "no cell". This is
                  // independent of React state/ref timing.
                  const target = event.target
                  // uxc-1 round 2 (reviewer): a keydown originating inside an
                  // open editor belongs to that editor. The text input consumes
                  // Enter/Escape itself, but the boolean `<select>` and the NULL
                  // button let them bubble to this row handler; before this
                  // guard a bubbled Enter fell through to the inspector gesture
                  // below. Contain on the event target (an ancestor editor
                  // wrapper) as well as on `editing`, so the check does not
                  // depend on when the edit state commits.
                  if (
                    editing !== null ||
                    (target instanceof HTMLElement && target.closest('.grid-cell-editor') !== null)
                  ) {
                    return
                  }
                  const targetColumn =
                    target instanceof HTMLElement &&
                    target !== event.currentTarget &&
                    target.dataset.colIndex !== undefined
                      ? Number(target.dataset.colIndex)
                      : null
                  // ug-5 (UG-11): Ctrl/Cmd+C copies the focused cell's display
                  // value. Only a ready, cell-targeted gesture is handled; a
                  // row-focused row and a not-yet-ready placeholder keep native
                  // copy untouched. The editor guard above already returned for
                  // an open editor and its controls, which is what keeps this
                  // copy from reading the cell underneath an editor. The target
                  // cell is resolved from the event's own DOM ancestry (the cell
                  // itself, or a node inside it) so a nested control can never
                  // be mistaken for the row; Enter/navigation keep their
                  // existing `targetColumn` resolution above, unchanged.
                  // `preventDefault` runs only for the handled cell gesture, so
                  // no other key behavior changes.
                  if (isCellCopyShortcut(event)) {
                    const copyCell =
                      target instanceof HTMLElement && target !== event.currentTarget
                        ? target.closest<HTMLElement>('[data-col-index]')
                        : null
                    if (status === 'ready' && copyCell !== null) {
                      const copyColumn = Number(copyCell.dataset.colIndex)
                      event.preventDefault()
                      copyFocusedCell(slot.row[copyColumn], copyColumn)
                    }
                    return
                  }
                  // Navigation resolves the column the same committed-truth way
                  // as Enter: the keydown's own DOM target first, then the
                  // synchronously mirrored keyboard intent (so a rapid arrow
                  // sequence does not depend on when the focus effect lands).
                  const arrowColumn = targetColumn ?? focusedColumnRef.current
                  if (event.key === 'Enter') {
                    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
                      return
                    }
                    // Enter on a focused cell edits it; Enter on the row (no
                    // cell focused) keeps the m3-3 inspector gesture.
                    if (targetColumn !== null && editingEnabled) {
                      beginEdit(item.index, targetColumn)
                    } else if (onOpenRecord !== undefined) {
                      onOpenRecord(item.index)
                    }
                    return
                  }
                  // S5 navigation. An open editor consumes its own arrow/Home/
                  // End keys (text caret, select options), so never steal focus
                  // while editing — Enter/Escape semantics are untouched.
                  if (editing !== null || !interactive || schema.length === 0) return
                  const lastColumn = schema.length - 1
                  switch (event.key) {
                    case 'ArrowDown':
                      event.preventDefault()
                      moveGridFocus(Math.min(item.index + 1, totalRows - 1), arrowColumn)
                      return
                    case 'ArrowUp':
                      event.preventDefault()
                      moveGridFocus(Math.max(item.index - 1, 0), arrowColumn)
                      return
                    case 'ArrowRight':
                      event.preventDefault()
                      moveGridFocus(
                        item.index,
                        arrowColumn === null ? 0 : Math.min(arrowColumn + 1, lastColumn),
                      )
                      return
                    case 'ArrowLeft':
                      event.preventDefault()
                      moveGridFocus(
                        item.index,
                        arrowColumn === null ? lastColumn : Math.max(arrowColumn - 1, 0),
                      )
                      return
                    case 'Home':
                      event.preventDefault()
                      moveGridFocus(event.ctrlKey || event.metaKey ? 0 : item.index, 0)
                      return
                    case 'End':
                      event.preventDefault()
                      moveGridFocus(
                        event.ctrlKey || event.metaKey ? totalRows - 1 : item.index,
                        lastColumn,
                      )
                      return
                    default:
                      return
                  }
                }}
                style={{
                  ...rowStyle,
                  height: item.size,
                  transform: `translateY(${String(item.start - headerHeight)}px)`,
                }}
              >
                {/*
                 * ug-11 (UG-12): the leading gutter, rendered for EVERY
                 * rendered row (loading/error included — the number is the
                 * row's position, not its payload). `role="rowheader"` is a
                 * legal row child inside a grid, and it makes the 1-based
                 * number the row's announced header cell. `data-row-number`
                 * is the 1-based value; `data-row-index` on the row stays the
                 * 0-based effective index (the jump/scroll contract).
                 */}
                <div
                  role="rowheader"
                  className="grid-row-number"
                  data-testid="grid-row-number"
                  data-row-number={item.index + 1}
                >
                  {item.index + 1}
                </div>
                {status === 'ready'
                  ? slot.row.map((cell, columnIndex) => {
                      const column = schema[columnIndex]
                      // Follow the logical row (AR-W1): after an epoch shift
                      // the editor renders on the captured row's new position
                      // and disappears if that row is no longer in the view.
                      const isEditing =
                        editing !== null &&
                        rowId !== null &&
                        editing.rowKey === rowId &&
                        editing.columnIndex === columnIndex
                      const dirty = rowEdits?.has(column?.name ?? '') ?? false
                      const isNull = cell === null || cell === undefined
                      const parsedType =
                        column === undefined ? undefined : parsedColumnTypes[columnIndex]
                      const kind =
                        parsedType === undefined ? 'unsupported' : cellEditorKind(parsedType)
                      return (
                        <div
                          key={columnIndex}
                          role="gridcell"
                          className={`grid-cell${dirty ? ' grid-cell-dirty' : ''}${
                            isNull ? ' grid-cell-null' : ''
                          }`}
                          data-testid="grid-cell"
                          data-col-name={column?.name}
                          data-col-index={columnIndex}
                          data-dirty={dirty ? 'true' : 'false'}
                          data-null={isNull ? 'true' : undefined}
                          tabIndex={interactive && !isEditing ? -1 : undefined}
                          onFocus={(event) => {
                            if (event.target === event.currentTarget && interactive) {
                              setFocusedRow(item.index)
                              focusedColumnRef.current = columnIndex
                            }
                          }}
                          onDoubleClick={
                            editingEnabled
                              ? (event) => {
                                  event.stopPropagation()
                                  beginEdit(item.index, columnIndex)
                                }
                              : undefined
                          }
                        >
                          {isEditing && column !== undefined ? (
                            kind === 'boolean' ? (
                              <span
                                className="grid-cell-editor"
                                data-testid="grid-cell-editor"
                                onClick={(event) => {
                                  event.stopPropagation()
                                }}
                              >
                                <select
                                  className="grid-editor-input"
                                  data-testid="grid-editor-boolean"
                                  aria-label={`Edit ${column.name} on row ${String(item.index + 1)}`}
                                  autoFocus
                                  value={editing.draft === '' ? '' : editing.draft}
                                  onChange={(event) => {
                                    const next = event.target.value
                                    if (next === 'true') {
                                      commitEditValue({ kind: 'boolean', value: true })
                                    } else if (next === 'false') {
                                      commitEditValue({ kind: 'boolean', value: false })
                                    } else {
                                      // S-A2-1: the boolean select has NO blur
                                      // handler; this is its live "still open"
                                      // write (the true/false options commit
                                      // through `commitEditValue` above).
                                      reportEditorState({ open: true, invalid: false })
                                      setEditing({ ...editing, draft: next })
                                    }
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Escape') {
                                      event.preventDefault()
                                      event.stopPropagation()
                                      cancelEdit()
                                    }
                                  }}
                                >
                                  <option value="">true / false…</option>
                                  <option value="true">true</option>
                                  <option value="false">false</option>
                                </select>
                                <button
                                  type="button"
                                  className="grid-editor-null"
                                  data-testid="grid-editor-null"
                                  onMouseDown={(event) => {
                                    event.preventDefault()
                                  }}
                                  onClick={() => {
                                    commitEditValue(NULL_VALUE)
                                  }}
                                >
                                  NULL
                                </button>
                              </span>
                            ) : (
                              <span
                                className="grid-cell-editor"
                                data-testid="grid-cell-editor"
                                onClick={(event) => {
                                  event.stopPropagation()
                                }}
                              >
                                <input
                                  className="grid-editor-input"
                                  data-testid="grid-editor-input"
                                  aria-label={`Edit ${column.name} on row ${String(item.index + 1)}`}
                                  autoFocus
                                  spellCheck={false}
                                  autoComplete="off"
                                  value={editing.draft}
                                  onChange={(event) => {
                                    // S-A2-1: re-confirm the open editor on every
                                    // draft change (the ref write is cheap; the
                                    // host notification is deduped).
                                    reportEditorState({ open: true, invalid: false })
                                    setEditing({ ...editing, draft: event.target.value })
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                      event.preventDefault()
                                      event.stopPropagation()
                                      commitEditDraft()
                                    } else if (event.key === 'Escape') {
                                      event.preventDefault()
                                      event.stopPropagation()
                                      cancelEdit()
                                    }
                                  }}
                                  onBlur={commitEditDraft}
                                />
                                <button
                                  type="button"
                                  className="grid-editor-null"
                                  data-testid="grid-editor-null"
                                  onMouseDown={(event) => {
                                    // Keep the input focused: a blur here would
                                    // commit the draft before the NULL click.
                                    event.preventDefault()
                                  }}
                                  onClick={() => {
                                    commitEditValue(NULL_VALUE)
                                  }}
                                >
                                  NULL
                                </button>
                              </span>
                            )
                          ) : isNull ? (
                            <span className="grid-null-marker" data-testid="grid-cell-null">
                              NULL
                            </span>
                          ) : (
                            // m3-2 title policy: cells deliberately carry NO
                            // `title` attribute (payload × cells; CSS overflow
                            // is the display concern; the inspector shows full values).
                            formatCell(cell, column?.type, parsedType ?? null)
                          )}
                        </div>
                      )
                    })
                  : schema.map((_, columnIndex) => (
                      <div
                        key={columnIndex}
                        role="gridcell"
                        className="grid-cell"
                        data-testid="grid-cell"
                        data-col-index={columnIndex}
                        tabIndex={interactive ? -1 : undefined}
                        onFocus={(event) => {
                          if (event.target === event.currentTarget && interactive) {
                            setFocusedRow(item.index)
                            focusedColumnRef.current = columnIndex
                          }
                        }}
                        onDoubleClick={
                          // ug-19 (UG-19): a placeholder cell accepts the edit
                          // gesture too, so a double-click on a still-loading
                          // row QUEUES the edit (the ready-cell path opens it
                          // immediately; `beginEdit` decides). An `error` row
                          // keeps the pre-ug-19 silent no-op.
                          editingEnabled
                            ? (event) => {
                                event.stopPropagation()
                                beginEdit(item.index, columnIndex)
                              }
                            : undefined
                        }
                      >
                        {status === 'loading' ? '…' : '!'}
                      </div>
                    ))}
                {rowActionsEnabled && status === 'ready' && rowId !== null && (
                  // pt0-4 round-2: the per-row delete control is the grid's
                  // trailing actions column. aria-colcount already includes it
                  // (schema.length + 1 above), so the cell only needs the
                  // gridchild role for role="row" to be conforming.
                  <div className="grid-row-actions" role="gridcell" data-testid="grid-row-actions">
                    <button
                      type="button"
                      className="grid-row-delete"
                      data-testid="grid-row-delete"
                      data-row-index={item.index}
                      aria-label={`Delete row ${String(item.index)}`}
                      title={`Delete row ${String(item.index)}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        onDeleteRow(rowId)
                      }}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <footer className="grid-footer">
        {/* ug-4 (UG-9): the standing editing hint, rendered only where editing
            is actually wired (`editingEnabled`). Three gestures exist only in
            this file's handlers; a newcomer who never guesses double-click
            concludes Assay is a viewer. Visible text (not `visually-hidden`,
            never dismissible) and outside the role=grid subtree (UX-9), wired
            to the grid as its accessible description — and only when it is
            rendered, so the description never points at an absent element. */}
        {showEditHint && (
          <p className="grid-edit-hint" id={editHintId} data-testid="grid-edit-hint">
            Double-click a cell to edit · Enter edits the focused cell · Esc cancels
          </p>
        )}
        {/* ug-4 (UG-33): the keyboard grammar as a native disclosure beside
            Diagnostics. Every line below is verified against the handlers in
            this file, and each group is rendered only when that capability is
            wired in THIS instance: no key is advertised that does not work
            here. With no wired capability there is nothing to disclose, so
            the whole disclosure (and the description above) stays absent. */}
        {showKeyboardHelp && (
          <details className="grid-keyboard-help" data-testid="grid-keyboard-help">
            <summary>Keyboard</summary>
            {showEditKeys && (
              <>
                <p className="grid-keyboard-group">Edit</p>
                <dl>
                  <dt>Double-click a cell</dt>
                  <dd>Edit the cell — nested columns stay read-only.</dd>
                  <dt>
                    <kbd>Enter</kbd> on a focused cell
                  </dt>
                  <dd>Open the inline editor.</dd>
                  <dt>
                    <kbd>Esc</kbd>
                  </dt>
                  <dd>Cancel the open edit.</dd>
                </dl>
              </>
            )}
            {showInspectKeys && (
              <>
                <p className="grid-keyboard-group">Inspect</p>
                <dl>
                  <dt>
                    <kbd>Enter</kbd> on a focused row
                  </dt>
                  <dd>Open it in the record inspector (no cell focused).</dd>
                </dl>
              </>
            )}
            {showNavigateKeys && (
              <>
                <p className="grid-keyboard-group">Navigate</p>
                <dl>
                  <dt>
                    <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd>
                  </dt>
                  <dd>Move between cells.</dd>
                  <dt>
                    <kbd>Home</kbd> / <kbd>End</kbd>
                  </dt>
                  <dd>Jump to the row’s first or last cell.</dd>
                  <dt>
                    <kbd>Ctrl+Home</kbd> / <kbd>Ctrl+End</kbd>
                  </dt>
                  <dd>Jump to the grid’s first or last cell (Cmd on macOS).</dd>
                  <dt>
                    <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd>
                  </dt>
                  <dd>Enter or leave the grid.</dd>
                </dl>
              </>
            )}
          </details>
        )}
        {/* ux-3 (UX-9): request counters are diagnostics, not user copy —
            collapsed by default behind a native disclosure. Kept out of the
            role=grid element (see the viewport comment above). The shared
            `grid-stats` reader reads the span's `textContent`, which is
            independent of the open state. */}
        <details className="grid-diagnostics" data-testid="grid-diagnostics">
          <summary>Diagnostics</summary>
          <span data-testid="grid-stats">
            {`fetches=${String(stats.fetchCalls)} requested=${String(stats.rowsRequested)} received=${String(stats.rowsReceived)} maxSpan=${String(stats.maxSpanRows)} cached=${String(stats.cachedRows)}`}
          </span>
        </details>
        {/* WF-07 (WFD-07 option A): one static footer label beside the
            counters and the busy status. Deliberately NOT a live region: the
            text is updated in place on scroll/resize through the virtualizer
            re-render, never announced, and adds no focus target. */}
        <span className="grid-row-range" data-testid="grid-row-range">
          {rowRangeLabel}
        </span>
        {editError !== null && (
          // q-3: the visible rejection text is not itself a live region; the
          // app's single `aria-live="polite"` region announces it (value-free)
          // so commit success and rejection share one contract.
          <span data-testid="grid-edit-error">{editError}</span>
        )}
        {commandError !== null && (
          <span role="alert" data-testid="grid-command-error">
            {commandError}
          </span>
        )}
        {stats.failedSpans > 0 && (
          <button type="button" data-testid="grid-retry" onClick={() => model.retry()}>
            Retry {stats.failedSpans} failed window{stats.failedSpans === 1 ? '' : 's'}
          </button>
        )}
        {/* ug-19 (UG-19): the in-flight query-epoch status — one polite,
            value-free line rendered only while the host reports an epoch. It
            is a sibling in the footer, so Diagnostics, the counters, the
            edit/command errors and the retry button keep their existing
            presence and behavior. */}
        {busyStatus !== null && (
          <span className="grid-busy-status" role="status" data-testid="grid-busy-status">
            {busyStatus}
          </span>
        )}
      </footer>
    </div>
  )
}
