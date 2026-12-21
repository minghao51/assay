// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit tests for the m2-5 profile column classifier: pure string → kind
 * decisions pinned against the DuckDB 1.5.5 DESCRIBE spellings (verified via
 * the DuckDB CLI against the golden fixtures), plus the never-throws
 * degradation contract for unknown/hostile type strings.
 */
import { describe, expect, it } from 'vitest'
import { classifyProfileColumnType } from './profile-classify'

type ExpectedKind = 'numeric' | 'categorical' | 'other'
type ClassificationCase = readonly [type: string, expected: ExpectedKind]

const scalarCases: readonly ClassificationCase[] = [
  // Integer/decimal/float type strings are numeric.
  ['BIGINT', 'numeric'],
  ['INTEGER', 'numeric'],
  ['SMALLINT', 'numeric'],
  ['TINYINT', 'numeric'],
  ['HUGEINT', 'numeric'],
  ['UBIGINT', 'numeric'],
  ['DOUBLE', 'numeric'],
  ['FLOAT', 'numeric'],
  ['REAL', 'numeric'],
  // Parametrized decimal: the base type is matched after stripping parens
  // (the exact spelling wide.parquet's value_maybe_null reports).
  ['DECIMAL(21,1)', 'numeric'],
  ['DECIMAL', 'numeric'],
  ['NUMERIC(10,2)', 'numeric'],
  // Strings, booleans, and temporal types are categorical.
  ['VARCHAR', 'categorical'],
  ['BOOLEAN', 'categorical'],
  ['BOOL', 'categorical'],
  ['UUID', 'categorical'],
  // Temporal (documented m2-5 call): categorical top-k over the rendered
  // text; nullCount/distinctCount carry the rest.
  ['DATE', 'categorical'],
  ['TIMESTAMP', 'categorical'],
  ['TIMESTAMP WITH TIME ZONE', 'categorical'],
  ['TIME', 'categorical'],
]

const otherCases: readonly ClassificationCase[] = [
  // Nested and exotic types degrade gracefully to other. These are the exact
  // strings the golden fixtures report.
  ['STRUCT("name" VARCHAR, geo STRUCT(lat DECIMAL(21,1), lon DECIMAL(21,1)))', 'other'],
  ['VARCHAR[]', 'other'],
  ['STRUCT(passed BOOLEAN, score DOUBLE)', 'other'],
  ['JSON', 'other'],
  ['BLOB', 'other'],
  ['MAP(VARCHAR, BIGINT)', 'other'],
  ['UNION(a INTEGER, b VARCHAR)', 'other'],
  ['INTEGER[]', 'other'],
  // Parameterized-base list (DuckDB 1.5.5 renders exactly this in DESCRIBE):
  // the `[]` suffix must win over paren-stripping — reducing to `DECIMAL`
  // would misclassify a LIST as numeric and its `avg()` binder error would
  // escape `profile()`. Regression pin for exactly that string.
  ['DECIMAL(21,1)[]', 'other'],
  // Fixed-size arrays (m3-1; DESCRIBE spellings verified against DuckDB
  // 1.5.5). DESCRIBE renders these exact strings for
  // CREATE TABLE t(a INTEGER[2], …):
  ['INTEGER[2]', 'other'],
  ['VARCHAR[4]', 'other'],
  ['DECIMAL(21,1)[3]', 'other'],
  ['STRUCT(x INTEGER)[2]', 'other'],
  ['BIGINT[1000000]', 'other'],
  // Multi-dimensional arrays are arrays too.
  ['INTEGER[2][3]', 'other'],
  ['INTEGER[][]', 'other'],
  // Dimension text *inside* parens is not a top-level dimension, but the
  // container base already degrades:
  ['MAP(INTEGER[2], VARCHAR)', 'other'],
  ['STRUCT(a INTEGER[2], b VARCHAR[4])', 'other'],
  // A quoted identifier containing bracket-looking text is not an array:
  ['"INT[2]"', 'other'], // unknown, but NOT numeric
  ['"DECIMAL(21,1)[3]"', 'other'],
  // Truncated / unbalanced dimension syntax must never reach the numeric
  // path (the old substring check could be slipped past; the structural scan
  // fails closed):
  ['INTEGER[2', 'other'], // unbalanced [
  ['INTEGER]2[', 'other'], // stray closer
  ['DECIMAL(21,1))[3]', 'other'], // extra closer
  ['INTEGER[', 'other'],
  ['INTEGER [ 2 ]', 'other'],
  ['INTEGER[0]', 'other'],
  ['INTEGER[-1]', 'other'],
  ['DECIMAL(21,1) [3]', 'other'],
  ['[2]', 'other'],
  ['"UNTERMINATED[2]', 'other'],
  // Empty, unknown, and hostile strings never throw and degrade to other.
  ['', 'other'],
  ['   ', 'other'],
  ['SOMETHING_FUTURE', 'other'],
  // Truncated garbage still classifies by its base token (no throw); any
  // unrecognized input lands on `other`.
  ['STRUCT(', 'other'],
  ['" ; DROP TABLE users; --', 'other'],
]

describe('classifyProfileColumnType (m2-5)', () => {
  it.each(scalarCases)('classifies %j as %s', (type, expected) => {
    expect(classifyProfileColumnType(type)).toBe(expected)
  })

  it.each(otherCases)('classifies %j as %s', (type, expected) => {
    expect(classifyProfileColumnType(type)).toBe(expected)
  })
})
