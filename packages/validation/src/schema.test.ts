// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { classifyColumnType, describeUnbindableType } from './schema'

/**
 * Classifier pins (m5-1): the documented family table over engine type
 * strings. Classification is exact and case-sensitive — DESCRIBE
 * spellings only, honest rejection for everything else (the m5-2
 * engine agreement test pins that real DESCRIBE output matches the
 * recognized spellings).
 */

describe('classifyColumnType — the documented family table', () => {
  it.each([
    // numeric
    ['TINYINT', 'numeric'],
    ['SMALLINT', 'numeric'],
    ['INTEGER', 'numeric'],
    ['BIGINT', 'numeric'],
    ['HUGEINT', 'numeric'],
    ['UTINYINT', 'numeric'],
    ['USMALLINT', 'numeric'],
    ['UINTEGER', 'numeric'],
    ['UBIGINT', 'numeric'],
    ['UHUGEINT', 'numeric'],
    ['FLOAT', 'numeric'],
    ['DOUBLE', 'numeric'],
    ['DECIMAL', 'numeric'], // the bare m5-0 vocabulary spelling
    // textual
    ['VARCHAR', 'textual'],
    // boolean / temporal
    ['BOOLEAN', 'boolean'],
    ['DATE', 'temporal'],
    ['TIME', 'temporal'],
    ['TIME WITH TIME ZONE', 'temporal'],
    ['TIMESTAMP', 'temporal'],
    ['TIMESTAMP WITH TIME ZONE', 'temporal'],
    // DuckDB 1.5.5 DESCRIBE sub-second-resolution spellings (AR-V4)
    ['TIMESTAMP_S', 'temporal'],
    ['TIMESTAMP_MS', 'temporal'],
    ['TIMESTAMP_NS', 'temporal'],
    // uuid / json / blob
    ['UUID', 'uuid'],
    ['JSON', 'json'],
    ['BLOB', 'blob'],
    // parameterized forms classified honestly
    ['DECIMAL(10,2)', 'numeric'],
    ['DECIMAL(1,0)', 'numeric'],
    ['DECIMAL(38,38)', 'numeric'],
    ['DECIMAL(38,10)', 'numeric'],
    ['VARCHAR(3)', 'textual'],
    ['VARCHAR(0)', 'textual'],
    // malformed parameterized forms fail closed
    ['DECIMAL(10)', 'other'], // scale is mandatory in DESCRIBE output
    ['DECIMAL(0,0)', 'other'], // precision below the engine's documented range
    ['DECIMAL(39,0)', 'other'], // precision above DuckDB's 38
    ['DECIMAL(5,9)', 'other'], // scale > precision
    ['DECIMAL(a,b)', 'other'], // non-numeric parameters
    ['DECIMAL(10, 2)', 'other'], // spaces are not the canonical spelling
    ['DECIMAL()', 'other'], // empty parameters
    ['VARCHAR(-1)', 'other'],
    ['VARCHAR()', 'other'],
    ['VARCHAR(3', 'other'], // unterminated modifier
    // arrays, nested types, unknown spellings
    ['INTEGER[]', 'other'],
    ['VARCHAR[]', 'other'],
    ['DECIMAL(10,2)[]', 'other'],
    ['INTEGER[][]', 'other'],
    ['STRUCT(a INTEGER)', 'other'],
    ['MAP(VARCHAR, INTEGER)', 'other'],
    ['UNION(a INTEGER, b VARCHAR)', 'other'],
    ['ENUM(a, b)', 'other'],
    // Recognized DESCRIBE spellings with no bindable value family in v1 (AR-V4).
    ['INTERVAL', 'other'],
    ['BIT', 'other'],
    ['FOO', 'other'],
    ['varchar', 'other'], // case-sensitive: aliases/lowercase are not canonical output
    ['TEXT', 'other'], // an alias, never engine output — refused like the m5-0 vocabulary
    ['INT', 'other'],
    ['', 'other'],
  ])('classifyColumnType(%s) → %s', (type, family) => {
    expect(classifyColumnType(type)).toBe(family)
  })
})

describe('describeUnbindableType — honest rejection classes', () => {
  it.each([
    ['INTEGER[]', "array type 'INTEGER[]'"],
    ['STRUCT(a INTEGER)', "nested type 'STRUCT(a INTEGER)'"],
    ['MAP(VARCHAR, INTEGER)', "nested type 'MAP(VARCHAR, INTEGER)'"],
    ['UNION(a INTEGER, b VARCHAR)', "nested type 'UNION(a INTEGER, b VARCHAR)'"],
    ['ENUM(a, b)', "nested type 'ENUM(a, b)'"],
    ['FOO', "unknown engine type spelling 'FOO'"],
    // Recognized DESCRIBE output is never called an unknown spelling (AR-V4).
    ['INTERVAL', "recognized engine type 'INTERVAL' (no bindable value family in v1)"],
    ['BIT', "recognized engine type 'BIT' (no bindable value family in v1)"],
  ])('describeUnbindableType(%s) → %s', (type, description) => {
    expect(describeUnbindableType(type)).toBe(description)
  })
})
