// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  PIPELINE_NODE_CLASSES,
  canonicalNodeOrder,
  compareNodeIds,
  isExecutableNodeClass,
  isPipelineNodeClass,
  portTypeOf,
} from './ast.js'
import type { PipelineNode } from './ast.js'
import { describePipelineError } from './errors.js'
import type { PipelineError } from './errors.js'

/**
 * One row per ADR 0030 node class: the fixed class vocabulary, whether the
 * class is executable, and its coarse port type.
 */
const NODE_CLASSES: readonly (readonly [PipelineNode['type'], boolean, 'data' | 'gated'])[] = [
  ['source', true, 'data'],
  ['transform', true, 'data'],
  ['sql', true, 'data'],
  ['validate', false, 'gated'],
  ['diff', false, 'gated'],
  ['publish', false, 'gated'],
]

function nodeOf(type: PipelineNode['type']): PipelineNode {
  switch (type) {
    case 'source':
      return { id: 'x', type, source: { kind: 'file' } }
    case 'transform':
      return { id: 'x', type, inputs: ['a'], operation: { operation: 'filter', args: {} } }
    case 'sql':
      return { id: 'x', type, inputs: [], sql: 'SELECT 1' }
    case 'validate':
      return { id: 'x', type, input: 'a', contract: 'c.yaml' }
    case 'publish':
      return { id: 'x', type, input: 'a' }
    case 'diff':
      return { id: 'x', type, input: 'a', against: 'a' }
  }
}

const ERROR_RENDERINGS: readonly (readonly [string, PipelineError, string])[] = [
  [
    'located parse error',
    {
      code: 'unsupported-version',
      message: 'nope',
      path: 'version',
      line: 3,
      column: 9,
    },
    'version:3:9: nope',
  ],
  [
    'path-only DAG error',
    { code: 'cycle', message: 'loop', path: 'nodes.a', nodeId: 'a' },
    'nodes.a: loop',
  ],
]

describe('node-class vocabulary', () => {
  it.each(NODE_CLASSES)(
    'classifies %s per ADR 0030 (executable: %s, port type: %s)',
    (nodeClass, executable, portType) => {
      expect(isPipelineNodeClass(nodeClass)).toBe(true)
      expect(isExecutableNodeClass(nodeClass)).toBe(executable)
      expect(portTypeOf(nodeOf(nodeClass))).toBe(portType)
    },
  )

  it('recognizes exactly the ADR 0030 class list and refuses non-members', () => {
    // The table above names the six classes; the exported list must match it
    // exactly — no drift in either direction.
    expect([...PIPELINE_NODE_CLASSES].sort()).toEqual(
      NODE_CLASSES.map(([nodeClass]) => nodeClass).sort(),
    )
    expect(isPipelineNodeClass('mystery')).toBe(false)
    expect(isPipelineNodeClass(3)).toBe(false)
    expect(isPipelineNodeClass(undefined)).toBe(false)
  })
})

describe('canonical ordering', () => {
  it('sorts by code-unit order without mutating the input, and compareNodeIds is a total order', () => {
    const nodes: PipelineNode[] = [
      { id: 'b', type: 'source', source: { kind: 'file' } },
      { id: '1', type: 'source', source: { kind: 'file' } },
      { id: 'a', type: 'source', source: { kind: 'file' } },
    ]
    const sorted = canonicalNodeOrder(nodes)
    expect(sorted.map((node) => node.id)).toEqual(['1', 'a', 'b'])
    expect(nodes.map((node) => node.id)).toEqual(['b', '1', 'a'])
    expect(compareNodeIds('a', 'b')).toBeLessThan(0)
    expect(compareNodeIds('b', 'a')).toBeGreaterThan(0)
    expect(compareNodeIds('a', 'a')).toBe(0)
  })
})

describe('describePipelineError', () => {
  it.each(ERROR_RENDERINGS)('renders a %s', (_label, error, expected) => {
    expect(describePipelineError(error)).toBe(expected)
  })
})
