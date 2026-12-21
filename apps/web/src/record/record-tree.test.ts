// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { parseDuckDbType } from '../schema/parseType'
import type { DuckDbType } from '../schema/parseType'
import { formatNestedPreview } from '../grid/nested-preview'
import {
  buildRecordTree,
  collectBranchPaths,
  RECORD_TREE_DEFAULT_MAX_CHILDREN,
  RECORD_TREE_DEFAULT_MAX_DEPTH,
  RECORD_TREE_EXPANDED_MAX_CHILDREN,
  treeHasTruncation,
} from './record-tree'
import type { RecordTreeNode } from './record-tree'

/**
 * m3-3 unit tests for the record tree model. The pinned fixture expectations
 * mirror the m3-1 worker-boundary contract (@assay/testing's
 * `normalizeArrowCell` scenarios over `fixtures/jsonl/nested.jsonl`): structs
 * arrive as records in field order, lists as arrays / `{length, get}` slices,
 * 64-bit integers as bigint, timestamps as epoch-ms numbers, NULL as `null`.
 *
 * The shape/ordering and distinction tables below are `it.each` rows that name
 * themselves (`$name`), so a failure identifies the exact case. The leaf
 * rendering of bigints, undeclared epoch-ms timestamps and binary views is
 * `formatNestedPreview`'s rule — those rows pin the tree's classification and
 * its reuse of that one renderer, never a fork of it (the reuse pin is its own
 * block below).
 */

/** Child keys of a node, in order. */
function keysOf(node: RecordTreeNode): string[] {
  return node.children.map((child) => child.key)
}

/** Finds one child by key (tests address nodes by delivered key). */
function child(node: RecordTreeNode, key: string): RecordTreeNode {
  const found = node.children.find((candidate) => candidate.key === key)
  if (found === undefined) throw new Error(`no child keyed ${key}`)
  return found
}

/** Walks a node by delivered-key path (an empty path is the node itself). */
function nodeAt(node: RecordTreeNode, path: readonly string[]): RecordTreeNode {
  return path.reduce((current, key) => child(current, key), node)
}

/** One assertion on the node at a delivered-key path. */
type NodeCheck =
  | { readonly op: 'kind'; readonly path: readonly string[]; readonly kind: RecordTreeNode['kind'] }
  | { readonly op: 'keys'; readonly path: readonly string[]; readonly keys: readonly string[] }
  | {
      readonly op: 'summaries'
      readonly path: readonly string[]
      readonly summaries: readonly (string | undefined)[]
    }
  | { readonly op: 'summary'; readonly path: readonly string[]; readonly summary: string }
  | {
      readonly op: 'match'
      readonly path: readonly string[]
      readonly expected: Record<string, unknown>
    }

function applyChecks(tree: RecordTreeNode, checks: readonly NodeCheck[]): void {
  for (const check of checks) {
    const node = nodeAt(tree, check.path)
    switch (check.op) {
      case 'kind':
        expect(node.kind).toBe(check.kind)
        break
      case 'keys':
        expect(keysOf(node)).toEqual(check.keys)
        break
      case 'summaries':
        expect(node.children.map((childNode) => childNode.summary)).toEqual(check.summaries)
        break
      case 'summary':
        expect(node.summary).toBe(check.summary)
        break
      case 'match':
        expect(node).toMatchObject(check.expected)
        break
    }
  }
}

/** One row of a `buildRecordTree` table: input plus the checks it must satisfy. */
interface TreeRow {
  readonly name: string
  readonly columns: readonly string[]
  readonly cells: readonly unknown[]
  readonly columnTypes?: readonly (DuckDbType | null)[]
  readonly checks: readonly NodeCheck[]
}

function buildRow(row: TreeRow): RecordTreeNode {
  return row.columnTypes === undefined
    ? buildRecordTree({ columns: row.columns, cells: row.cells })
    : buildRecordTree({
        columns: row.columns,
        cells: row.cells,
        columnTypes: row.columnTypes,
      })
}

/** A grid row shaped like nested.jsonl row id 1 through the Arrow boundary. */
function rowId1(): { columns: string[]; cells: unknown[] } {
  return {
    columns: [
      'id',
      'kind',
      'label',
      'score',
      'deep',
      'meta',
      'tags',
      'events',
      'hole',
      'weird "quoted" key',
    ],
    cells: [
      1n,
      'alpha',
      'plain alpha row',
      10n,
      { a: { b: { c: 1n } } },
      { src: 'sensor-a', ver: 1n },
      ['x', 'y'],
      [
        { at: 1740823200000, ok: true },
        { at: 1740823500000, ok: false },
      ],
      null,
      1n,
    ],
  }
}

/** `['x', <hole>, 'z']` — a sparse array (index 1 is absent, never assigned). */
function sparseTags(): string[] {
  const sparse: string[] = ['x']
  sparse[2] = 'z'
  return sparse
}

/** The Arrow list-slice shape: numeric length + positional get. */
function arrowListSlice(values: readonly string[]): { length: number; get(i: number): unknown } {
  return { length: values.length, get: (index: number) => values[index] }
}

describe('buildRecordTree — shape and ordering', () => {
  it.each<TreeRow>([
    {
      name: 'root children are keyed by schema column order, not cell or alphabetic order',
      columns: ['z', 'm', 'a'],
      cells: [1n, 2n, 3n],
      checks: [
        { op: 'kind', path: [], kind: 'object' },
        { op: 'keys', path: [], keys: ['z', 'm', 'a'] },
      ],
    },
    {
      name: 'structs are objects in the delivered own-key order (never re-sorted)',
      columns: ['meta'],
      cells: [{ ver: 1n, src: 's' }],
      checks: [
        { op: 'kind', path: ['meta'], kind: 'object' },
        // Delivered order, not alphabetical.
        { op: 'keys', path: ['meta'], keys: ['ver', 'src'] },
      ],
    },
    {
      name: 'plain arrays are classified as arrays with positional keys',
      columns: ['tags'],
      cells: [['x', 'y']],
      checks: [
        { op: 'kind', path: ['tags'], kind: 'array' },
        { op: 'keys', path: ['tags'], keys: ['0', '1'] },
      ],
    },
    {
      name: 'Arrow list slices ({length, get}) are arrays with positional keys too',
      columns: ['tags'],
      cells: [arrowListSlice(['x', 'y'])],
      checks: [
        { op: 'kind', path: ['tags'], kind: 'array' },
        { op: 'keys', path: ['tags'], keys: ['0', '1'] },
        { op: 'summary', path: ['tags', '1'], summary: '"y"' },
      ],
    },
    {
      name: 'sparse arrays traverse positionally — holes surface as undefined leaves',
      columns: ['tags'],
      cells: [sparseTags()],
      checks: [
        { op: 'keys', path: ['tags'], keys: ['0', '1', '2'] },
        { op: 'match', path: ['tags', '1'], expected: { kind: 'leaf', summary: 'undefined' } },
      ],
    },
    {
      name: 'duplicate column names stay two children (keys are data, not identity)',
      columns: ['id', 'id'],
      cells: [1n, 2n],
      checks: [
        { op: 'keys', path: [], keys: ['id', 'id'] },
        { op: 'summaries', path: [], summaries: ['1', '2'] },
      ],
    },
    {
      name: 'extra cells beyond the schema are ignored (unnamed data cannot render honestly)',
      columns: ['id'],
      cells: [1n, 'surplus'],
      checks: [{ op: 'keys', path: [], keys: ['id'] }],
    },
    {
      name: 'an empty row renders as an empty root',
      columns: [],
      cells: [],
      checks: [{ op: 'keys', path: [], keys: [] }],
    },
  ])('$name', (row) => {
    applyChecks(buildRow(row), row.checks)
  })
})

describe('buildRecordTree — honest value distinctions (nested.jsonl contract)', () => {
  it.each<TreeRow>([
    {
      name: 'NULL is a null node with no children',
      columns: ['n'],
      cells: [null],
      checks: [
        { op: 'match', path: ['n'], expected: { kind: 'null', summary: 'null', children: [] } },
      ],
    },
    {
      name: 'the empty string is a leaf rendered "" (never null)',
      columns: ['s'],
      cells: [''],
      checks: [
        { op: 'match', path: ['s'], expected: { kind: 'leaf', summary: '""', children: [] } },
      ],
    },
    {
      name: 'an empty list is an empty array node',
      columns: ['l'],
      cells: [[]],
      checks: [
        { op: 'match', path: ['l'], expected: { kind: 'array', summary: '[]', children: [] } },
      ],
    },
    {
      name: 'an empty object is an empty object node',
      columns: ['o'],
      cells: [{}],
      checks: [
        { op: 'match', path: ['o'], expected: { kind: 'object', summary: '{}', children: [] } },
      ],
    },
    {
      name: '64-bit integers render as number-strings (bigint cells 1n and -9n)',
      columns: ['id', 'score'],
      cells: [1n, -9n],
      checks: [
        { op: 'match', path: ['id'], expected: { kind: 'leaf', summary: '1' } },
        { op: 'match', path: ['score'], expected: { kind: 'leaf', summary: '-9' } },
      ],
    },
    {
      name: 'epoch-ms timestamps stay plain numbers when no declared type is given',
      columns: ['events'],
      cells: [[{ at: 1740823200000, ok: true }]],
      checks: [
        {
          op: 'match',
          path: ['events', '0', 'at'],
          expected: { kind: 'leaf', summary: '1740823200000' },
        },
      ],
    },
    {
      name: 'binary views summarize as byte counts, never a byte dump',
      columns: ['blob'],
      cells: [new Uint8Array([1, 2, 3])],
      checks: [{ op: 'match', path: ['blob'], expected: { kind: 'leaf', summary: '<3 bytes>' } }],
    },
    {
      // Defensive only: the transport does not deliver Dates.
      name: 'Dates render as quoted ISO leaves',
      columns: ['when'],
      cells: [new Date('2025-03-01T10:00:00Z')],
      checks: [
        {
          op: 'match',
          path: ['when'],
          expected: { kind: 'leaf', summary: '"2025-03-01T10:00:00.000Z"' },
        },
      ],
    },
    {
      name: 'a missing cell (undefined) stays a leaf distinct from null',
      columns: ['x'],
      cells: [],
      checks: [{ op: 'match', path: ['x'], expected: { kind: 'leaf', summary: 'undefined' } }],
    },
  ])('$name', (row) => {
    applyChecks(buildRow(row), row.checks)
  })
})

describe('buildRecordTree — full depth beyond the preview cap', () => {
  it('carries depth-3+ leaves the capped preview elides', () => {
    const tree = buildRecordTree(rowId1())
    const c = child(child(child(child(tree, 'deep'), 'a'), 'b'), 'c')
    expect(c).toMatchObject({ kind: 'leaf', summary: '1' })
    // The summary of `deep` is still the capped preview (bounded collapse view).
    expect(child(tree, 'deep').summary).toBe('{"a":{"b":{"c":…}}}')
  })

  it('renders the quoting-hostile key verbatim as data', () => {
    const tree = buildRecordTree(rowId1())
    expect(keysOf(tree)[9]).toBe('weird "quoted" key')
    expect(child(tree, 'weird "quoted" key')).toMatchObject({ kind: 'leaf', summary: '1' })
  })

  it('preserves NULLs at depth: NULL struct field, NULL leaf, NULL list element, NULL element', () => {
    const tree = buildRecordTree({
      columns: ['deep', 'meta', 'tags', 'events'],
      cells: [
        { a: { b: { c: null } } },
        { src: null, ver: 3n },
        ['x', null, 'z'],
        [{ at: null, ok: true }, null],
      ],
    })
    expect(child(child(child(child(tree, 'deep'), 'a'), 'b'), 'c')).toMatchObject({
      kind: 'null',
      summary: 'null',
    })
    expect(child(child(tree, 'meta'), 'src')).toMatchObject({ kind: 'null', summary: 'null' })
    expect(child(child(tree, 'tags'), '1')).toMatchObject({ kind: 'null', summary: 'null' })
    expect(child(child(child(tree, 'events'), '0'), 'at')).toMatchObject({
      kind: 'null',
      summary: 'null',
    })
    expect(child(tree, 'events').children[1]).toMatchObject({ kind: 'null', children: [] })
  })

  it('classifies whole-NULL containers as null nodes without children', () => {
    const tree = buildRecordTree({ columns: ['deep', 'tags'], cells: [null, null] })
    expect(child(tree, 'deep')).toMatchObject({ kind: 'null', summary: 'null', children: [] })
    expect(child(tree, 'tags')).toMatchObject({ kind: 'null', summary: 'null', children: [] })
  })
})

describe('buildRecordTree — totality under hostile input', () => {
  it('never throws on a cyclic value: the re-entered container becomes a marked leaf', () => {
    const hostile: Record<string, unknown> = { name: 'loop' }
    hostile['self'] = hostile
    const tree = buildRecordTree({ columns: ['hostile'], cells: [hostile] })
    const node = child(tree, 'hostile')
    expect(node.kind).toBe('object')
    expect(child(node, 'self')).toMatchObject({ kind: 'leaf', summary: '(circular)', children: [] })
  })

  it('degrades one throwing getter to a marked leaf without sinking its siblings', () => {
    const hostile = {
      get boom(): string {
        throw new Error('hostile getter')
      },
      fine: 'ok',
    }
    const tree = buildRecordTree({ columns: ['hostile'], cells: [hostile] })
    const node = child(tree, 'hostile')
    expect(keysOf(node)).toEqual(['boom', 'fine'])
    expect(child(node, 'boom')).toMatchObject({ kind: 'leaf', summary: '(unreadable)' })
    expect(child(node, 'fine')).toMatchObject({ kind: 'leaf', summary: '"ok"' })
  })

  it('survives a list whose positional getter throws', () => {
    const hostileSlice = {
      length: 2,
      get(index: number): unknown {
        if (index === 1) throw new Error('hostile get')
        return 'x'
      },
    }
    const tree = buildRecordTree({ columns: ['tags'], cells: [hostileSlice] })
    const tags = child(tree, 'tags')
    expect(tags.kind).toBe('array')
    expect(child(tags, '0').summary).toBe('"x"')
    expect(child(tags, '1')).toMatchObject({ kind: 'leaf', summary: '(unreadable)' })
  })

  it('survives a proxy whose ownKeys trap throws', () => {
    const proxy = new Proxy(
      {},
      {
        ownKeys(): readonly string[] {
          throw new Error('hostile ownKeys')
        },
        getOwnPropertyDescriptor(): PropertyDescriptor | undefined {
          return { configurable: true, enumerable: true }
        },
        get(): unknown {
          return 1n
        },
      },
    )
    const tree = buildRecordTree({ columns: ['p'], cells: [proxy] })
    expect(child(tree, 'p')).toMatchObject({ kind: 'leaf', summary: '(unreadable)', children: [] })
  })

  it('is total across a seeded sweep of hostile shapes', () => {
    const shapes: unknown[] = [
      undefined,
      null,
      NaN,
      Infinity,
      -0,
      2n ** 64n,
      '',
      new Map([[1, 2]]),
      new Set([1]),
      /regex/,
      Symbol('s'),
      () => 'function',
      { length: 'not-a-number', get: () => null },
      { length: -1, get: () => null },
      [1, [2, [3, [4, [5]]]]],
      { toJSON: () => ({ x: 1 }) },
    ]
    for (const [index, shape] of shapes.entries()) {
      expect(() =>
        buildRecordTree({ columns: [`c${String(index)}`], cells: [shape] }),
      ).not.toThrow()
    }
  })
})

describe('buildRecordTree — determinism and summary reuse', () => {
  it('builds the identical tree for identical input', () => {
    expect(JSON.stringify(buildRecordTree(rowId1()))).toBe(
      JSON.stringify(buildRecordTree(rowId1())),
    )
  })

  it('summaries are formatNestedPreview renders — reuse, not a fork', () => {
    const tree = buildRecordTree(rowId1())
    for (const node of [child(tree, 'deep'), child(tree, 'tags'), child(tree, 'hole')]) {
      const value = rowId1().cells[rowId1().columns.indexOf(node.key)]
      expect(node.summary).toBe(formatNestedPreview(value))
    }
  })
})

describe('collectBranchPaths — expand-all affordance geometry', () => {
  it('lists every object/array path in render order, using the component path scheme', () => {
    const paths = collectBranchPaths(buildRecordTree(rowId1()))
    expect(paths).toEqual([
      'deep',
      'deep/a',
      'deep/a/b',
      'meta',
      'tags',
      'events',
      'events/0',
      'events/1',
    ])
  })

  it('returns empty for an all-leaf row and includes empty containers as leaves-to-be', () => {
    expect(collectBranchPaths(buildRecordTree({ columns: ['id'], cells: [1n] }))).toEqual([])
    // Empty containers are branches (renderable, expandable — their children list is just empty).
    const paths = collectBranchPaths(buildRecordTree({ columns: ['l', 'o'], cells: [[], {}] }))
    expect(paths).toEqual(['l', 'o'])
  })
})

/** Total node count (the bound AR-W8 makes structural). */
function countNodes(node: RecordTreeNode): number {
  let total = 1
  for (const childNode of node.children) total += countNodes(childNode)
  return total
}

describe('buildRecordTree — AR-W8 length and depth caps', () => {
  it('caps a large list, records the omitted count, and bounds the node count', () => {
    const big = Array.from({ length: 500 }, (_, index) => index)
    const tree = buildRecordTree({ columns: ['big'], cells: [big] })
    const node = child(tree, 'big')
    expect(node.children).toHaveLength(RECORD_TREE_DEFAULT_MAX_CHILDREN)
    expect(node.omittedChildren).toBe(500 - RECORD_TREE_DEFAULT_MAX_CHILDREN)
    // One root + one container + capped children; never the full 500.
    expect(countNodes(tree)).toBe(2 + RECORD_TREE_DEFAULT_MAX_CHILDREN)
    expect(treeHasTruncation(tree)).toBe(true)
  })

  it('caps a wide record with the same discipline', () => {
    const record: Record<string, number> = {}
    for (let index = 0; index < 300; index++) record[`k${String(index)}`] = index
    const tree = buildRecordTree({ columns: ['rec'], cells: [record] })
    const node = child(tree, 'rec')
    expect(node.children).toHaveLength(RECORD_TREE_DEFAULT_MAX_CHILDREN)
    expect(node.omittedChildren).toBe(300 - RECORD_TREE_DEFAULT_MAX_CHILDREN)
  })

  it('caps a deep chain and marks the node depthCapped (not empty)', () => {
    let deep: unknown = 'leaf'
    for (let index = 0; index < RECORD_TREE_DEFAULT_MAX_DEPTH + 3; index++) {
      deep = { next: deep }
    }
    const tree = buildRecordTree({ columns: ['deep'], cells: [deep] })
    let node = child(tree, 'deep')
    let depth = 1
    while (node.children.length > 0) {
      node = node.children[0]!
      depth += 1
    }
    expect(node.depthCapped).toBe(true)
    expect(node.children).toEqual([])
    expect(depth).toBe(RECORD_TREE_DEFAULT_MAX_DEPTH)
    expect(treeHasTruncation(tree)).toBe(true)
  })

  it('honest markers only: small values are uncapped and report no truncation', () => {
    expect(treeHasTruncation(buildRecordTree(rowId1()))).toBe(false)
    expect(treeHasTruncation(buildRecordTree({ columns: ['id'], cells: [1n] }))).toBe(false)
  })

  it('the expanded caps are progressive disclosure, not data loss', () => {
    const big = Array.from({ length: 500 }, (_, index) => index)
    const expanded = buildRecordTree(
      { columns: ['big'], cells: [big] },
      { maxChildren: RECORD_TREE_EXPANDED_MAX_CHILDREN },
    )
    const node = child(expanded, 'big')
    expect(node.children).toHaveLength(500)
    expect(node.omittedChildren).toBeUndefined()
    expect(treeHasTruncation(expanded)).toBe(false)
  })
})

// ---- R-13: per-column parsed types for nested `UHUGEINT` summaries ----
//
// The Record inspector is the full-value layer, so an optional `columnTypes`
// channel (the m4-5 per-column pattern) lets each node's summary decode a
// declared `UHUGEINT`/decimal leaf exactly. Every fail-soft case — absent type,
// non-`UHUGEINT` type, wrong-width payload — keeps today's `<N bytes>`.

/** A 16-byte little-endian **unsigned** payload (Arrow `FixedSizeBinary(16)`). */
function uhugeintBytes(value: bigint): Uint8Array {
  const bytes = new Uint8Array(16)
  let rest = value
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return bytes
}

/** 2^64 — above the signed 64-bit range, so the digits prove the unsigned decode. */
const TWO_TO_64 = 18446744073709551616n

describe('buildRecordTree — nested UHUGEINT summaries via column types (R-13)', () => {
  it('shows the exact value in the struct summary and its nested leaf', () => {
    const tree = buildRecordTree({
      columns: ['meta'],
      cells: [{ big: uhugeintBytes(TWO_TO_64) }],
      columnTypes: [parseDuckDbType('STRUCT("big" UHUGEINT)')],
    })
    expect(child(tree, 'meta')).toMatchObject({
      kind: 'object',
      summary: '{"big":18446744073709551616}',
    })
    expect(child(child(tree, 'meta'), 'big')).toMatchObject({
      kind: 'leaf',
      summary: '18446744073709551616',
    })
  })

  it('shows the exact value for list elements and a list-of-struct field', () => {
    const list = buildRecordTree({
      columns: ['bigs'],
      cells: [[uhugeintBytes(TWO_TO_64), uhugeintBytes(0n)]],
      columnTypes: [parseDuckDbType('UHUGEINT[]')],
    })
    expect(child(list, 'bigs').summary).toBe('[18446744073709551616,0]')
    expect(child(child(list, 'bigs'), '0')).toMatchObject({
      kind: 'leaf',
      summary: '18446744073709551616',
    })
    const nested = buildRecordTree({
      columns: ['rows'],
      cells: [[{ big: uhugeintBytes(TWO_TO_64) }]],
      columnTypes: [parseDuckDbType('STRUCT("big" UHUGEINT)[]')],
    })
    expect(child(child(child(nested, 'rows'), '0'), 'big')).toMatchObject({
      kind: 'leaf',
      summary: '18446744073709551616',
    })
  })

  it.each<TreeRow>([
    {
      name: 'no column types supplied — both the struct summary and its leaf keep <N bytes>',
      columns: ['meta', 'blob'],
      cells: [{ big: uhugeintBytes(TWO_TO_64) }, new Uint8Array(16)],
      checks: [
        { op: 'summary', path: ['meta'], summary: '{"big":<16 bytes>}' },
        { op: 'match', path: ['meta', 'big'], expected: { summary: '<16 bytes>' } },
        { op: 'match', path: ['blob'], expected: { kind: 'leaf', summary: '<16 bytes>' } },
      ],
    },
    {
      name: 'a declared BLOB(16) column keeps its honest byte-count summary',
      columns: ['b'],
      cells: [new Uint8Array(16).fill(7)],
      columnTypes: [parseDuckDbType('BLOB')],
      checks: [{ op: 'match', path: ['b'], expected: { kind: 'leaf', summary: '<16 bytes>' } }],
    },
    {
      name: 'a wrong-width (8-byte) payload at a UHUGEINT position fails soft to <8 bytes>',
      columns: ['meta'],
      cells: [{ big: new Uint8Array(8) }],
      columnTypes: [parseDuckDbType('STRUCT("big" UHUGEINT)')],
      checks: [
        { op: 'summary', path: ['meta'], summary: '{"big":<8 bytes>}' },
        { op: 'match', path: ['meta', 'big'], expected: { summary: '<8 bytes>' } },
      ],
    },
    {
      name: 'a missing columnTypes entry is type-blind (only the typed column decodes)',
      columns: ['meta', 'other'],
      cells: [{ big: uhugeintBytes(TWO_TO_64) }, { big: uhugeintBytes(TWO_TO_64) }],
      columnTypes: [parseDuckDbType('STRUCT("big" UHUGEINT)')],
      checks: [
        { op: 'summary', path: ['meta'], summary: '{"big":18446744073709551616}' },
        { op: 'summary', path: ['other'], summary: '{"big":<16 bytes>}' },
      ],
    },
  ])('fail-soft: $name', (row) => {
    applyChecks(buildRow(row), row.checks)
  })
})

// ---- R-5 (WF-O2): declared temporal column types reach every summary ----
//
// The tree is still "schema in, values out" (contract §4.2): node kinds, keys,
// child order and the `(circular)`/`(unreadable)` markers come from `columns`
// and the values' own delivered order. Declared types are hints for leaf
// SUMMARIES only, and every summary is `formatNestedPreview`'s render of the
// value — the same path the grid preview uses, so parity is inherited.

describe('buildRecordTree — declared temporal column types (R-5 / WF-O2)', () => {
  it.each<TreeRow>([
    {
      name: 'a root temporal leaf renders the scalar cell text, quoted (§4.5 framing)',
      columns: ['ts', 'd', 'tm'],
      cells: [1709214312123.456, 1709164800000, 49512123456n],
      columnTypes: [parseDuckDbType('TIMESTAMP'), parseDuckDbType('DATE'), parseDuckDbType('TIME')],
      checks: [
        {
          op: 'match',
          path: ['ts'],
          expected: { kind: 'leaf', summary: '"2024-02-29T13:45:12.123456Z"' },
        },
        { op: 'match', path: ['d'], expected: { kind: 'leaf', summary: '"2024-02-29"' } },
        { op: 'match', path: ['tm'], expected: { kind: 'leaf', summary: '"13:45:12.123456"' } },
      ],
    },
    {
      // The committed fixture declares `events STRUCT("at" TIMESTAMP, ok BOOLEAN)[]`
      // (CLI-verified), so `at` decodes at full depth — the tree inherits the
      // preview's decode rather than forking a second decoder.
      name: 'a nested struct/list element temporal leaf (the nested.jsonl shape)',
      columns: ['events'],
      cells: [
        [
          { at: 1740823200000, ok: true },
          { at: 1740823500000, ok: false },
        ],
      ],
      columnTypes: [parseDuckDbType('STRUCT("at" TIMESTAMP, "ok" BOOLEAN)[]')],
      checks: [
        {
          op: 'summary',
          path: ['events'],
          summary:
            '[{"at":"2025-03-01T10:00:00Z","ok":true},{"at":"2025-03-01T10:05:00Z","ok":false}]',
        },
        {
          op: 'match',
          path: ['events', '0', 'at'],
          expected: { kind: 'leaf', summary: '"2025-03-01T10:00:00Z"' },
        },
        {
          op: 'match',
          path: ['events', '1', 'at'],
          expected: { kind: 'leaf', summary: '"2025-03-01T10:05:00Z"' },
        },
        // Non-temporal siblings are untouched.
        {
          op: 'match',
          path: ['events', '0', 'ok'],
          expected: { kind: 'leaf', summary: 'true' },
        },
      ],
    },
    {
      name: 'a MAP value leaf renders through the declared value type (§3.2 map rule)',
      columns: ['m'],
      cells: [{ shifted: 1709214312123.456, leap: 1709164800000 }],
      columnTypes: [parseDuckDbType('MAP(VARCHAR, TIMESTAMP)')],
      checks: [
        { op: 'kind', path: ['m'], kind: 'object' },
        {
          op: 'summary',
          path: ['m'],
          summary: '{"shifted":"2024-02-29T13:45:12.123456Z","leap":"2024-02-29T00:00:00Z"}',
        },
        // Keys stay keys (their own order), and each value is a decoded leaf.
        { op: 'keys', path: ['m'], keys: ['shifted', 'leap'] },
        {
          op: 'match',
          path: ['m', 'leap'],
          expected: { kind: 'leaf', summary: '"2024-02-29T00:00:00Z"' },
        },
      ],
    },
  ])('declared temporal types: $name', (row) => {
    applyChecks(buildRow(row), row.checks)
  })

  it('never decodes TIMESTAMP_NS — root, nested or in a list', () => {
    const tree = buildRecordTree({
      columns: ['ns', 's', 'nsList'],
      cells: [1709214312123.4568, { ns: 1709214312123.4568 }, [1709214312123.4568]],
      columnTypes: [
        parseDuckDbType('TIMESTAMP_NS'),
        parseDuckDbType('STRUCT("ns" TIMESTAMP_NS)'),
        parseDuckDbType('TIMESTAMP_NS[]'),
      ],
    })
    expect(child(tree, 'ns')).toMatchObject({ kind: 'leaf', summary: '1709214312123.4568' })
    expect(child(child(tree, 's'), 'ns')).toMatchObject({
      kind: 'leaf',
      summary: '1709214312123.4568',
    })
    expect(child(child(tree, 'nsList'), '0')).toMatchObject({
      kind: 'leaf',
      summary: '1709214312123.4568',
    })
  })

  it('treats a short/absent/null columnTypes entry as type-blind (fail-soft)', () => {
    const tree = buildRecordTree({
      columns: ['ts', 'other', 'explicitNull'],
      cells: [1709214312123.456, 1709214312123.456, 1709214312123.456],
      columnTypes: [parseDuckDbType('TIMESTAMP'), null],
    })
    expect(child(tree, 'ts')).toMatchObject({
      kind: 'leaf',
      summary: '"2024-02-29T13:45:12.123456Z"',
    })
    expect(child(tree, 'other')).toMatchObject({ kind: 'leaf', summary: '1709214312123.456' })
    expect(child(tree, 'explicitNull')).toMatchObject({
      kind: 'leaf',
      summary: '1709214312123.456',
    })
  })

  it('keeps totality, markers and child caps with declared types on hostile values (including a hostile payload at a declared temporal position)', () => {
    const hostile: Record<string, unknown> = { t: 1709214312123.456 }
    hostile['self'] = hostile
    const throwing = {
      get boom(): string {
        throw new Error('hostile getter')
      },
      t: 1709214312123.456,
    }
    const tree = buildRecordTree({
      columns: ['hostile', 'throwing'],
      cells: [hostile, throwing],
      columnTypes: [
        parseDuckDbType('STRUCT("t" TIMESTAMP, "self" STRUCT("t" TIMESTAMP))'),
        parseDuckDbType('STRUCT("boom" TIMESTAMP, "t" TIMESTAMP)'),
      ],
    })
    expect(child(child(tree, 'hostile'), 'self')).toMatchObject({
      kind: 'leaf',
      summary: '(circular)',
    })
    expect(child(child(tree, 'hostile'), 't')).toMatchObject({
      kind: 'leaf',
      summary: '"2024-02-29T13:45:12.123456Z"',
    })
    expect(child(child(tree, 'throwing'), 'boom')).toMatchObject({
      kind: 'leaf',
      summary: '(unreadable)',
    })
    expect(child(child(tree, 'throwing'), 't')).toMatchObject({
      kind: 'leaf',
      summary: '"2024-02-29T13:45:12.123456Z"',
    })
    // The caps are unchanged by the type channel: the 120-char preview cap and
    // the AR-W8 child cap both still apply (a 1000-key map is still capped).
    const wide: Record<string, unknown> = {}
    for (let index = 0; index < 1000; index++) wide[`k${String(index)}`] = 1709214312123.456
    const capped = buildRecordTree({
      columns: ['m'],
      cells: [wide],
      columnTypes: [parseDuckDbType('MAP(VARCHAR, TIMESTAMP)')],
    })
    expect(child(capped, 'm').children).toHaveLength(100)
    expect(child(capped, 'm').omittedChildren).toBe(900)
    expect(child(capped, 'm').summary.length).toBe(120)

    // A hostile payload at a DECLARED temporal position (a throwing getter at
    // a TIMESTAMP field) still never throws: the type hint changes only the
    // summary attempt, so the garbage degrades to the same `(unreadable)` leaf
    // as it does without declared types.
    const hostileTemporal = {
      get t(): unknown {
        throw new Error('hostile getter')
      },
    }
    const declared = buildRecordTree({
      columns: ['s'],
      cells: [hostileTemporal],
      columnTypes: [parseDuckDbType('STRUCT("t" TIMESTAMP)')],
    })
    expect(child(declared, 's').kind).toBe('object')
    expect(child(child(declared, 's'), 't')).toMatchObject({
      kind: 'leaf',
      summary: '(unreadable)',
    })
  })
})
