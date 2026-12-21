// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { isAlias, parseDocument } from 'yaml'
import { parsePipeline } from './parse.js'
import { validatePipelineDocument } from './validate.js'
import { MATERIALIZATION_MODES, materializationOf } from './ast.js'
import type { MaterializationMode, PipelineNode, PipelineV1 } from './ast.js'
import type { PipelineError, PipelineErrorCode } from './errors.js'

const BASE = `version: 1
pipeline: demo
nodes:
  a:
    type: source
    source:
      kind: file
      path: ./a.parquet
`

const BASE_NODE: PipelineNode = {
  id: 'a',
  type: 'source',
  source: { kind: 'file', path: './a.parquet' },
}

const BASE_AST: PipelineV1 = { version: 1, pipeline: 'demo', nodes: [BASE_NODE] }

function errorsOf(text: string): readonly PipelineError[] {
  const result = parsePipeline(text)
  if (result.ok)
    throw new Error(`expected a parse failure, got: ${JSON.stringify(result.pipeline)}`)
  return result.errors
}

function codesOf(text: string): string[] {
  return errorsOf(text).map((error) => error.code)
}

function parseOk(text: string): PipelineV1 {
  const result = parsePipeline(text)
  if (!result.ok) {
    throw new Error(`expected success, got: ${result.errors.map((e) => e.message).join('; ')}`)
  }
  return result.pipeline
}

/** Find the first real YAML alias node in a parsed document (for the p2-1 (f) probe). */
function findAlias(node: unknown): { resolve: (...args: unknown[]) => unknown } | null {
  if (node === null || typeof node !== 'object') return null
  if (isAlias(node)) return node as { resolve: (...args: unknown[]) => unknown }
  const candidate = node as {
    items?: readonly unknown[]
    key?: unknown
    value?: unknown
  }
  for (const item of candidate.items ?? []) {
    const hit = findAlias(item)
    if (hit !== null) return hit
  }
  if ('key' in candidate || 'value' in candidate) {
    const hit = findAlias(candidate.key) ?? findAlias(candidate.value)
    if (hit !== null) return hit
  }
  return null
}

interface ValidDocCase {
  readonly name: string
  readonly yaml: string
  readonly expected: PipelineV1
}

const VALID_DOCS: readonly ValidDocCase[] = [
  {
    name: 'parses a minimal source pipeline and sorts nodes by id',
    yaml: `version: 1
pipeline: demo
nodes:
  z:
    type: sql
    inputs: []
    sql: SELECT 1
  a:
    type: source
    source:
      kind: file
      path: ./a.parquet
`,
    expected: {
      version: 1,
      pipeline: 'demo',
      nodes: [BASE_NODE, { id: 'z', type: 'sql', inputs: [], sql: 'SELECT 1' }],
    },
  },
  {
    name: 'normalizes an empty publish requires list to absent',
    yaml: `${BASE}
  out:
    type: publish
    input: a
    requires: []
`,
    expected: {
      version: 1,
      pipeline: 'demo',
      nodes: [BASE_NODE, { id: 'out', type: 'publish', input: 'a' }],
    },
  },
  {
    name: 'parses the settled diff shape (input + against, both table refs)',
    yaml: `${BASE}
  d:
    type: diff
    against: a
    input: a
`,
    expected: {
      version: 1,
      pipeline: 'demo',
      nodes: [BASE_NODE, { id: 'd', type: 'diff', input: 'a', against: 'a' }],
    },
  },
  {
    name: 'parses validate and publish (typed-but-reserved)',
    yaml: `${BASE}
  v:
    type: validate
    input: a
    contract: contracts/a.yaml
  p:
    type: publish
    input: a
    requires: [v]
`,
    expected: {
      version: 1,
      pipeline: 'demo',
      nodes: [
        BASE_NODE,
        { id: 'p', type: 'publish', input: 'a', requires: ['v'] },
        { id: 'v', type: 'validate', input: 'a', contract: 'contracts/a.yaml' },
      ],
    },
  },
  {
    name: 'accepts an empty nodes mapping',
    yaml: 'version: 1\npipeline: demo\nnodes: {}\n',
    expected: { version: 1, pipeline: 'demo', nodes: [] },
  },
  {
    name: 'accepts a leading BOM',
    yaml: `\uFEFF${BASE}`,
    expected: BASE_AST,
  },
  {
    name: 'applies materialization to source, transform, and sql (data-port classes)',
    yaml: `${BASE}
  s:
    type: source
    materialization: table
    source: {kind: file}
  t:
    type: transform
    materialization: cache
    inputs: [s]
    operation: {filter: {}}
  q:
    type: sql
    materialization: export
    inputs: [t]
    sql: SELECT 1
`,
    expected: {
      version: 1,
      pipeline: 'demo',
      nodes: [
        BASE_NODE,
        {
          id: 'q',
          type: 'sql',
          materialization: 'export',
          inputs: ['t'],
          sql: 'SELECT 1',
        },
        {
          id: 's',
          type: 'source',
          materialization: 'table',
          source: { kind: 'file' },
        },
        {
          id: 't',
          type: 'transform',
          materialization: 'cache',
          inputs: ['s'],
          operation: { operation: 'filter', args: {} },
        },
      ],
    },
  },
]

describe('parsePipeline: valid documents', () => {
  it.each(VALID_DOCS)('$name', ({ yaml, expected }) => {
    expect(parseOk(yaml)).toEqual(expected)
  })
})

interface MalformedCase {
  readonly name: string
  readonly yaml: string
  readonly codes: readonly PipelineErrorCode[]
  readonly path?: string
  readonly nodeId?: string
  readonly messageIncludes?: string
  readonly line?: number
  readonly column?: number
  readonly located?: boolean
}

const MALFORMED: readonly MalformedCase[] = [
  {
    name: 'returns a typed error for an empty document',
    yaml: '',
    codes: ['wrong-type'],
  },
  {
    name: 'returns a typed error for a comment-only document',
    yaml: '   \n# only a comment\n',
    codes: ['wrong-type'],
  },
  {
    name: 'rejects a non-mapping root (sequence)',
    yaml: '[]',
    codes: ['wrong-type'],
  },
  {
    name: 'rejects a non-mapping root (scalar)',
    yaml: 'just a scalar',
    codes: ['wrong-type'],
  },
  {
    name: 'requires version at the document root',
    yaml: 'pipeline: demo\nnodes: {}\n',
    codes: ['missing-key'],
  },
  {
    name: 'requires pipeline at the document root',
    yaml: 'version: 1\nnodes: {}\n',
    codes: ['missing-key'],
  },
  {
    name: 'requires nodes at the document root',
    yaml: 'version: 1\npipeline: demo\n',
    codes: ['missing-key'],
  },
  {
    name: 'rejects an unsupported version alone',
    yaml: 'version: 2\npipeline: demo\nnodes: {}\n',
    codes: ['unsupported-version'],
  },
  {
    name: 'rejects a non-numeric version',
    yaml: "version: '1'\npipeline: demo\nnodes: {}\n",
    codes: ['wrong-type'],
  },
  {
    name: 'rejects an unknown root key',
    yaml: 'version: 1\npipeline: demo\nnodes: {}\nname: x\n',
    codes: ['unknown-key'],
  },
  {
    name: 'rejects a duplicate root key',
    yaml: 'version: 1\nversion: 1\npipeline: demo\nnodes: {}\n',
    codes: ['duplicate-key'],
  },
  {
    name: 'rejects a non-mapping nodes value',
    yaml: 'version: 1\npipeline: demo\nnodes: [a]\n',
    codes: ['wrong-type'],
  },
  {
    name: 'rejects an empty pipeline name',
    yaml: "version: 1\npipeline: ''\nnodes: {}\n",
    codes: ['out-of-range'],
  },
  {
    name: 'rejects a NUL-bearing pipeline name',
    yaml: 'version: 1\npipeline: "a\\0b"\nnodes: {}\n',
    codes: ['out-of-range'],
  },
  {
    name: 'locates errors with visible line/column',
    yaml: 'version: 2\npipeline: demo\nnodes: {}\n',
    codes: ['unsupported-version'],
    path: 'version',
    line: 1,
    column: 10,
  },
  {
    name: 'locates errors with a visible column after a leading BOM',
    yaml: '\uFEFFversion: 2\npipeline: demo\nnodes: {}\n',
    codes: ['unsupported-version'],
    path: 'version',
    line: 1,
    column: 10,
  },
  {
    name: 'requires a node type',
    yaml: `${BASE}\n  x:\n    source: {kind: file}\n`,
    codes: ['missing-key'],
  },
  {
    name: 'rejects an unknown node class',
    yaml: `${BASE}\n  x:\n    type: mystery\n`,
    codes: ['unknown-node-class'],
    nodeId: 'x',
  },
  {
    name: 'rejects a non-mapping node body',
    yaml: `${BASE}\n  x: 3\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'rejects an empty node id',
    yaml: `${BASE}\n  '':\n    type: source\n    source: {kind: file}\n`,
    codes: ['out-of-range'],
  },
  {
    name: 'rejects a duplicate node key',
    yaml: `${BASE}\n  a:\n    type: source\n    source: {kind: file}\n`,
    codes: ['duplicate-key'],
  },
  {
    name: 'requires the diff against reference',
    yaml: `${BASE}\n  d:\n    type: diff\n    input: a\n`,
    codes: ['missing-key'],
  },
  {
    name: 'requires the diff input reference',
    yaml: `${BASE}\n  d:\n    type: diff\n    against: a\n`,
    codes: ['missing-key'],
  },
  {
    name: 'rejects an unknown diff key',
    yaml: `${BASE}\n  d:\n    type: diff\n    input: a\n    against: a\n    nested: 1\n`,
    codes: ['unknown-key'],
  },
  {
    name: 'rejects a sequence for a diff reference',
    yaml: `${BASE}\n  d:\n    type: diff\n    input: [a]\n    against: a\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'requires the source block',
    yaml: `${BASE}\n  x:\n    type: source\n`,
    codes: ['missing-key'],
  },
  {
    name: 'requires the source kind',
    yaml: `${BASE}\n  x:\n    type: source\n    source: {path: p}\n`,
    codes: ['missing-key'],
  },
  {
    name: 'rejects a non-mapping source config',
    yaml: `${BASE}\n  x:\n    type: source\n    source: 3\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'rejects a non-string source kind',
    yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: 3}\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'rejects keys not allowed on a source node',
    yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file}\n    inputs: [a]\n`,
    codes: ['unknown-key'],
  },
  {
    name: 'rejects a non-finite generic value (.inf)',
    yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, extra: .inf}\n`,
    codes: ['out-of-range'],
  },
  {
    name: 'rejects a tagged generic value (!!binary)',
    yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, extra: !!binary aGk=}\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'rejects NUL in a generic string value',
    yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, path: "a\\0b"}\n`,
    codes: ['out-of-range'],
  },
  {
    name: 'rejects duplicate generic keys',
    yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, path: p, path: q}\n`,
    codes: ['duplicate-key', 'duplicate-key'],
  },
  {
    name: 'requires transform inputs and operation',
    yaml: `${BASE}\n  x:\n    type: transform\n`,
    codes: ['missing-key', 'missing-key'],
  },
  {
    name: 'rejects an empty inputs list with port-arity',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: []\n    operation: {filter: {}}\n`,
    codes: ['port-arity'],
  },
  {
    name: 'rejects a non-list transform inputs value',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: a\n    operation: {filter: {}}\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'rejects a non-string transform input entry',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: [1]\n    operation: {filter: {}}\n`,
    codes: ['invalid-reference', 'port-arity'],
  },
  {
    name: 'rejects an empty transform input reference',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: ['']\n    operation: {filter: {}}\n`,
    codes: ['invalid-reference', 'port-arity'],
  },
  {
    name: 'rejects duplicate transform references',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: [a, a]\n    operation: {filter: {}}\n`,
    codes: ['duplicate-reference'],
  },
  {
    name: 'requires exactly one transform operation (none given)',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: [a]\n    operation: {}\n`,
    codes: ['out-of-range'],
  },
  {
    name: 'requires exactly one transform operation (two given)',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: [a]\n    operation: {filter: {}, join: {}}\n`,
    codes: ['out-of-range'],
  },
  {
    name: 'rejects non-mapping transform operation arguments',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: [a]\n    operation: {filter: 3}\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'rejects keys misplaced from other node classes',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: [a]\n    operation: {filter: {}}\n    contract: c\n`,
    codes: ['unknown-key'],
  },
  {
    name: 'requires sql inputs and sql text',
    yaml: `${BASE}\n  x:\n    type: sql\n`,
    codes: ['missing-key', 'missing-key'],
  },
  {
    name: 'rejects empty sql text',
    yaml: `${BASE}\n  x:\n    type: sql\n    inputs: []\n    sql: ''\n`,
    codes: ['out-of-range'],
  },
  {
    name: 'rejects non-string materialization values as wrong-type',
    yaml: `${BASE}\n  x:\n    type: source\n    materialization: 3\n    source: {kind: file}\n`,
    codes: ['wrong-type'],
    path: 'nodes.x.materialization',
  },
  {
    name: 'rejects an unknown materialization mode (mystery)',
    yaml: `${BASE}\n  x:\n    type: source\n    materialization: mystery\n    source: {kind: file}\n`,
    codes: ['out-of-range'],
    path: 'nodes.x.materialization',
    located: true,
  },
  {
    name: 'rejects a wrong-case materialization mode (View)',
    yaml: `${BASE}\n  x:\n    type: source\n    materialization: View\n    source: {kind: file}\n`,
    codes: ['out-of-range'],
    path: 'nodes.x.materialization',
    located: true,
  },
  {
    name: 'rejects a leading-space materialization mode',
    yaml: `${BASE}\n  x:\n    type: source\n    materialization: ' view'\n    source: {kind: file}\n`,
    codes: ['out-of-range'],
    path: 'nodes.x.materialization',
    located: true,
  },
  {
    name: 'rejects a trailing-space materialization mode',
    yaml: `${BASE}\n  x:\n    type: source\n    materialization: 'view '\n    source: {kind: file}\n`,
    codes: ['out-of-range'],
    path: 'nodes.x.materialization',
    located: true,
  },
  {
    name: 'rejects the British spelling of materialization as unknown-key',
    yaml: `${BASE}\n  x:\n    type: source\n    materialisation: table\n    source: {kind: file}\n`,
    codes: ['unknown-key'],
    path: 'nodes.x',
  },
  {
    name: 'rejects the typo key materalization as unknown-key',
    yaml: `${BASE}\n  x:\n    type: source\n    materalization: table\n    source: {kind: file}\n`,
    codes: ['unknown-key'],
    path: 'nodes.x',
  },
  {
    name: 'rejects materialization on a gated validate node',
    yaml: `${BASE}\n  x:\n    type: validate\n    input: a\n    contract: c.yaml\n    materialization: table\n`,
    codes: ['unknown-key'],
  },
  {
    name: 'rejects materialization on a gated publish node',
    yaml: `${BASE}\n  x:\n    type: publish\n    input: a\n    materialization: table\n`,
    codes: ['unknown-key'],
  },
  {
    name: 'rejects materialization on a gated diff node',
    yaml: `${BASE}\n  x:\n    type: diff\n    input: a\n    against: a\n    materialization: table\n`,
    codes: ['unknown-key'],
  },
  {
    name: 'requires validate input and contract',
    yaml: `${BASE}\n  x:\n    type: validate\n`,
    codes: ['missing-key', 'missing-key'],
  },
  {
    name: 'rejects a sequence for the validate single input reference',
    yaml: `${BASE}\n  x:\n    type: validate\n    input: [a]\n    contract: c\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'requires publish input',
    yaml: `${BASE}\n  x:\n    type: publish\n`,
    codes: ['missing-key'],
  },
  {
    name: 'rejects a non-list publish requires value',
    yaml: `${BASE}\n  x:\n    type: publish\n    input: a\n    requires: a\n`,
    codes: ['wrong-type'],
  },
  {
    name: 'rejects a non-string publish requires entry',
    yaml: `${BASE}\n  x:\n    type: publish\n    input: a\n    requires: [1]\n`,
    codes: ['invalid-reference'],
  },
  {
    name: 'rejects an assay_-prefixed node id with reserved-identifier',
    yaml: `${BASE}\n  assay_overlay_ord:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: 'assay_',
  },
  {
    name: 'rejects the reserved prefix case-insensitively (ASSAY_X)',
    yaml: `${BASE}\n  ASSAY_X:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
  },
  {
    name: 'rejects the reserved prefix after trimming a leading space',
    yaml: `${BASE}\n  ${JSON.stringify(' assay_x')}:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: 'assay_',
  },
  {
    name: 'rejects the reserved prefix after trimming a trailing space',
    yaml: `${BASE}\n  ${JSON.stringify('assay_x ')}:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: 'assay_',
  },
  {
    name: 'rejects the reserved prefix after trimming surrounding whitespace',
    yaml: `${BASE}\n  ${JSON.stringify('  ASSAY_X  ')}:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: 'assay_',
  },
]

describe('parsePipeline: malformed documents report typed, located errors', () => {
  it.each(MALFORMED)('$name', (row) => {
    const errors = errorsOf(row.yaml)
    expect(
      errors.map((error) => error.code),
      row.name,
    ).toEqual(row.codes)
    if (row.path !== undefined) {
      expect(errors[0], row.name).toMatchObject({ code: row.codes[0], path: row.path })
    }
    if (row.nodeId !== undefined) {
      expect(errors[0], row.name).toMatchObject({ code: row.codes[0], nodeId: row.nodeId })
    }
    if (row.line !== undefined) {
      expect(errors[0], row.name).toMatchObject({ line: row.line, column: row.column })
    }
    if (row.located === true) {
      expect(typeof errors[0]?.line, row.name).toBe('number')
      expect(typeof errors[0]?.column, row.name).toBe('number')
    }
    if (row.messageIncludes !== undefined) {
      expect(errors[0]?.message, row.name).toContain(row.messageIncludes)
    }
  })
})

interface HintCase {
  readonly name: string
  readonly yaml: string
  readonly codes: readonly PipelineErrorCode[]
  readonly path?: string
  readonly messageIncludes: readonly string[]
}

const HINTS: readonly HintCase[] = [
  {
    name: 'names the unknown root key with a hint',
    yaml: 'version: 1\npipeline: demo\nnodes: {}\nname: x\n',
    codes: ['unknown-key'],
    messageIncludes: ['unknown key "name"'],
  },
  {
    name: 'names the misplaced key with a valid-only-in hint',
    yaml: `${BASE}\n  x:\n    type: transform\n    inputs: [a]\n    operation: {filter: {}}\n    contract: c\n`,
    codes: ['unknown-key'],
    messageIncludes: ['valid only in'],
  },
  {
    name: 'names the reserved assay_ namespace for a verbatim reserved id',
    yaml: `${BASE}\n  assay_overlay_ord:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: ['assay_'],
  },
  {
    name: 'names the reserved assay_ namespace after trimming a leading space',
    yaml: `${BASE}\n  ${JSON.stringify(' assay_x')}:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: ['assay_'],
  },
  {
    name: 'names the reserved assay_ namespace after trimming a trailing space',
    yaml: `${BASE}\n  ${JSON.stringify('assay_x ')}:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: ['assay_'],
  },
  {
    name: 'names the reserved assay_ namespace after trimming surrounding whitespace',
    yaml: `${BASE}\n  ${JSON.stringify('  ASSAY_X  ')}:\n    type: source\n    source: {kind: file}\n`,
    codes: ['reserved-identifier'],
    path: 'nodes',
    messageIncludes: ['assay_'],
  },
]

describe('parsePipeline: hints and messages name the offending key', () => {
  it.each(HINTS)('$name', (row) => {
    const errors = errorsOf(row.yaml)
    expect(
      errors.map((error) => error.code),
      row.name,
    ).toEqual(row.codes)
    if (row.path !== undefined) {
      expect(errors[0], row.name).toMatchObject({ code: row.codes[0], path: row.path })
    }
    for (const text of row.messageIncludes) {
      expect(errors[0]?.message, row.name).toContain(text)
    }
  })
})

interface AliasCycleCase {
  readonly name: string
  readonly yaml: string
}

const ALIAS_CYCLES: readonly AliasCycleCase[] = [
  {
    name: 'rejects a node-level alias cycle',
    yaml: `version: 1
pipeline: demo
nodes:
  a: &a
    type: source
    source: *a
`,
  },
  {
    name: 'rejects a map self-cycle inside generic config',
    yaml: `version: 1
pipeline: demo
nodes:
  a:
    type: source
    source: &s
      kind: file
      self: *s
`,
  },
  {
    name: 'rejects a deep map cycle inside generic config',
    yaml: `version: 1
pipeline: demo
nodes:
  a:
    type: source
    source: &s
      kind: file
      nested:
        deep: *s
`,
  },
  {
    name: 'rejects a seq-in-map cycle inside generic config',
    yaml: `version: 1
pipeline: demo
nodes:
  a:
    type: source
    source: &s
      kind: file
      list:
        - *s
`,
  },
]

describe('parsePipeline: alias cycles', () => {
  it.each(ALIAS_CYCLES)('$name', ({ name, yaml }) => {
    let result: ReturnType<typeof parsePipeline> | undefined
    // Total: an alias cycle must become a typed error, never a stack-overflow
    // throw from the generic-value walk.
    expect(() => {
      result = parsePipeline(yaml)
    }, name).not.toThrow()
    expect(result?.ok, name).toBe(false)
    if (result !== undefined && !result.ok) {
      expect(result.errors, name).toHaveLength(1)
      expect(result.errors[0]?.code, name).toBe('yaml-syntax')
    }
  })
})

describe('parsePipeline: YAML semantics', () => {
  it('treats a YAML merge key as ordinary data (no merge is applied)', () => {
    // YAML 1.2 core has no merge-key feature; `<<` is an ordinary mapping key
    // and the format carries it verbatim. This pins the documented behavior
    // so the parser comment cannot drift back to claiming merge keys are
    // refused.
    const pipeline = parseOk(`${BASE}
  x:
    type: source
    source:
      kind: file
      <<: {path: ./merged.parquet}
`)
    const node = pipeline.nodes.find((candidate) => candidate.id === 'x')
    expect(node?.type).toBe('source')
    if (node?.type === 'source') {
      expect(Object.hasOwn(node.source, '<<')).toBe(true)
      expect(node.source['<<']).toEqual({ path: './merged.parquet' })
      // No merge was applied: the would-be merged key is absent.
      expect(Object.hasOwn(node.source, 'path')).toBe(false)
    }
  })
})

describe('parsePipeline: deep alias resolution stays a hard failure (p2-1 (f))', () => {
  it('re-throws a RangeError from alias resolution instead of swallowing it', () => {
    // `resolveNode` used to `catch { return null }`, swallowing a RangeError
    // from the YAML resolver (deep overspend / "Maximum call stack size
    // exceeded"). Real deep-nesting input is intercepted by the library's own
    // parse-time depth guard, so this pin injects the resolver failure at the
    // seam to prove the catch narrows: a RangeError propagates instead of
    // degrading to an innocuous null node.
    const text = `${BASE}\n  x:\n    type: source\n    source: *missing\n`
    const doc = parseDocument(text, { uniqueKeys: false })
    const alias = findAlias(doc.contents)
    expect(alias).not.toBeNull()
    if (alias === null) return
    alias.resolve = () => {
      throw new RangeError('Maximum call stack size exceeded')
    }
    expect(() => validatePipelineDocument(doc, text)).toThrow(RangeError)
  })

  // Rider (p2-2): the injected-Error probe guards the catch-degrade branch of
  // `resolveNode`; it is NOT a duplicate of the natural `*missing` probe — that
  // one resolves without throwing and would still pass under a `throw error`
  // widening mutant. Keep both rows. The other half of the catch narrowing
  // (item (f)): a non-RangeError resolver throw must NOT propagate — it
  // degrades to null and is reported as a typed, located document error,
  // mirroring the RangeError probe.
  const text = `${BASE}\n  x:\n    type: source\n    source: *missing\n`
  const cases = [
    {
      name: 'degrades an injected non-RangeError resolver failure to typed, located errors',
      injectError: true,
    },
    {
      name: 'still degrades an ordinary unresolvable alias to a typed, located error',
      injectError: false,
    },
  ] as const

  it.each(cases)('$name', ({ injectError }) => {
    const doc = parseDocument(text, { uniqueKeys: false })
    if (injectError) {
      const alias = findAlias(doc.contents)
      expect(alias).not.toBeNull()
      if (alias === null) return
      alias.resolve = () => {
        throw new Error('resolver failure that is not a RangeError')
      }
    }
    let result: ReturnType<typeof validatePipelineDocument> | undefined
    expect(() => {
      result = validatePipelineDocument(doc, text)
    }).not.toThrow()
    const errors = result?.errors ?? []
    expect(errors.length).toBeGreaterThan(0)
    for (const error of errors) {
      expect(error.code).toBeTruthy()
      expect(error.path).toBeTruthy()
      expect(typeof error.line).toBe('number')
      expect(typeof error.column).toBe('number')
    }
  })
})

describe('parsePipeline: materialization (p2-2; ADR 0033)', () => {
  it('pins the ADR 0033 mode vocabulary literally', () => {
    expect(MATERIALIZATION_MODES).toEqual([
      'ephemeral',
      'view',
      'table',
      'cache',
      'incremental',
      'export',
      'publish',
    ])
  })

  interface ModeCase {
    readonly name: string
    readonly materialization: MaterializationMode | undefined
    readonly expected: MaterializationMode
  }

  const cases: readonly ModeCase[] = [
    {
      name: 'absent defaults to view and never spells the default out',
      materialization: undefined,
      expected: 'view',
    },
    ...MATERIALIZATION_MODES.map((mode) => ({
      name:
        mode === 'view'
          ? 'explicit view normalizes to absent'
          : `${mode} is carried through as written`,
      materialization: mode,
      expected: mode,
    })),
  ]

  it.each(cases)('$name', ({ materialization, expected }) => {
    const text = `${BASE}\n  x:\n    type: source\n${
      materialization === undefined ? '' : `    materialization: ${materialization}\n`
    }    source: {kind: file}\n`
    const pipeline = parseOk(text)
    const node = pipeline.nodes.find((candidate) => candidate.id === 'x')
    expect(node?.type).toBe('source')
    if (node?.type !== 'source') return
    if (expected === 'view') {
      // The default normalizes to absent (one shape per meaning).
      expect(Object.hasOwn(node, 'materialization')).toBe(false)
    } else {
      expect(node.materialization).toBe(expected)
    }
    expect(materializationOf(node)).toBe(expected)
  })
})

describe('parsePipeline: numbers are exact or rejected (p-2)', () => {
  type NumberCase =
    | {
        readonly name: string
        readonly yaml: string
        readonly accepted: true
        readonly limit: number
      }
    | {
        readonly name: string
        readonly yaml: string
        readonly accepted: false
        readonly codes: readonly PipelineErrorCode[]
        readonly path?: string
        readonly messageIncludes?: string
        readonly messageExcludes?: string
      }

  const cases: readonly NumberCase[] = [
    {
      name: 'rejects a 17th-significant-digit generic number, naming the written literal',
      yaml: `${BASE}\n  x:\n    type: source\n    source:\n      kind: file\n      limit: 9007199254740993\n`,
      accepted: false,
      codes: ['imprecise-number'],
      path: 'nodes.x.source.limit',
      messageIncludes: '9007199254740993',
      messageExcludes: '9007199254740992',
    },
    {
      name: 'rejects an imprecise version with imprecise-number (reported alone)',
      yaml: 'version: 9007199254740993\npipeline: demo\nnodes: {}\n',
      accepted: false,
      codes: ['imprecise-number'],
      path: 'version',
    },
    {
      name: 'accepts exactly representable large numbers and keeps them exact',
      yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, limit: 9007199254740992}\n`,
      accepted: true,
      limit: 9007199254740992,
    },
    {
      name: 'accepts exact exponential spellings (9.007199254740992e15)',
      yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, limit: 9.007199254740992e15}\n`,
      accepted: true,
      limit: 9007199254740992,
    },
    {
      name: 'rejects inexact exponential spellings (9.007199254740993e15)',
      yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, limit: 9.007199254740993e15}\n`,
      accepted: false,
      codes: ['imprecise-number'],
      path: 'nodes.x.source.limit',
    },
    {
      name: 'fails closed on spellings whose exact value cannot be verified (hex)',
      yaml: `${BASE}\n  x:\n    type: source\n    source: {kind: file, mask: 0x1F}\n`,
      accepted: false,
      codes: ['imprecise-number'],
      path: 'nodes.x.source.mask',
      messageIncludes: '0x1F',
    },
  ]

  it.each(cases)('$name', (row) => {
    if (row.accepted) {
      const pipeline = parseOk(row.yaml)
      const node = pipeline.nodes.find((candidate) => candidate.id === 'x')
      expect(node?.type).toBe('source')
      if (node?.type !== 'source') return
      expect(node.source.limit).toBe(row.limit)
      return
    }
    const errors = errorsOf(row.yaml)
    expect(
      errors.map((error) => error.code),
      row.name,
    ).toEqual(row.codes)
    if (row.path !== undefined) {
      expect(errors[0], row.name).toMatchObject({ code: row.codes[0], path: row.path })
    }
    if (row.messageIncludes !== undefined) {
      expect(errors[0]?.message, row.name).toContain(row.messageIncludes)
    }
    if (row.messageExcludes !== undefined) {
      expect(errors[0]?.message, row.name).not.toContain(row.messageExcludes)
    }
  })
})

describe('parsePipeline: totality', () => {
  it('returns a typed error for non-string input', () => {
    const result = parsePipeline(123 as unknown as string)
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          code: 'wrong-type',
          message: 'the pipeline source must be a string of YAML text',
          path: 'document',
          line: 1,
          column: 1,
        },
      ],
    })
  })

  it('reports YAML syntax problems and stops walking, turning unresolved-tag warnings into yaml-syntax errors', () => {
    const errors = errorsOf('version: 1\npipeline: [unterminated\n')
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.every((error) => error.code === 'yaml-syntax')).toBe(true)
    expect(errors[0]?.line).toBeGreaterThanOrEqual(1)
    expect(codesOf('version: 1\npipeline: !unknown demo\nnodes: {}\n')).toContain('yaml-syntax')
  })

  it('never throws on arbitrary text', () => {
    for (const text of [
      '{',
      ':',
      '- ',
      '[',
      ']',
      '&a *a',
      '!!binary aGk=',
      '\u0000',
      'a'.repeat(10000),
    ]) {
      expect(() => parsePipeline(text)).not.toThrow()
    }
  })
})

describe('parsePipeline: reserved assay_* node ids (p-2)', () => {
  it('keeps everything else permissive (similar prefixes, hostile text, __proto__)', () => {
    for (const id of ['assay', 'assayx', 'my_assay_x', '__proto__', 'weird "quoted" key']) {
      const pipeline = parseOk(
        `${BASE}\n  ${JSON.stringify(id)}:\n    type: source\n    source: {kind: file}\n`,
      )
      expect(pipeline.nodes.map((node) => node.id)).toContain(id)
    }
  })
})
