// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { FORBIDDEN_KEYWORDS, classifyVerbatimSql } from './sql-safety.js'
import type { VerbatimSqlRefusal } from './sql-safety.js'

/**
 * The forbidden keywords this classifier has been reviewed to refuse. This is
 * an explicit, committed list that is independent of the live
 * `FORBIDDEN_KEYWORDS` set, so deleting an entry from the set fails a pin
 * (the parametrized probe alone cannot: it iterates the live set, so a
 * removed entry simply stops being probed). Additions do not require this
 * list to change — the probe iterates the live set, so a new keyword is
 * exercised automatically.
 */
const REVIEWED_FORBIDDEN_KEYWORDS = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'DROP',
  'ALTER',
  'COPY',
  'ATTACH',
  'DETACH',
  'PRAGMA',
  'SET',
  'CALL',
  'INSTALL',
  'LOAD',
  'EXPORT',
  'IMPORT',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'TRUNCATE',
  'MERGE',
  'GRANT',
  'REVOKE',
  'VACUUM',
  'CHECKPOINT',
  'INTO',
  'UNLOAD',
  'USE',
  'RESET',
] as const

function accepts(sql: string): boolean {
  return classifyVerbatimSql(sql).ok
}

function refusal(sql: string): VerbatimSqlRefusal | 'accepted' {
  const result = classifyVerbatimSql(sql)
  return result.ok ? 'accepted' : result.refusal
}

describe('classifyVerbatimSql: accepted read statements', () => {
  it('accepts the read allowlist and is case-insensitive for leading keywords', () => {
    for (const sql of [
      'SELECT 1',
      'SELECT * FROM t',
      'WITH x AS (SELECT 1) SELECT * FROM x',
      'VALUES (1), (2)',
      'FROM t',
      'TABLE t',
      'PIVOT t ON x USING sum(y)',
      '(SELECT 1)',
    ]) {
      expect(accepts(sql), sql).toBe(true)
    }
    expect(accepts('select 1')).toBe(true)
    expect(accepts('SeLeCt 1')).toBe(true)
    expect(accepts('with x as (select 1) select * from x')).toBe(true)
  })

  it('accepts a single trailing semicolon and trailing comments', () => {
    expect(accepts('SELECT 1;')).toBe(true)
    expect(accepts('SELECT 1; -- done')).toBe(true)
    expect(accepts('SELECT 1; /* done */')).toBe(true)
    expect(accepts('SELECT 1;;')).toBe(true)
  })
})

describe('classifyVerbatimSql: lexical awareness (injection probes do not flip it)', () => {
  // One row per lexical construct that must keep a forbidden word, separator,
  // or comment marker inert; each row names itself in the title.
  const LEXICAL_AWARE_QUERIES: readonly (readonly [string, string])[] = [
    ['a string literal carrying a statement separator', `SELECT '; DROP TABLE t' AS "delete"`],
    ['a string literal carrying a line-comment marker', `SELECT '-- not a comment'`],
    ['a string literal carrying a block-comment marker', `SELECT '/* not a comment */'`],
    ['a quoted identifier containing a semicolon', 'SELECT "a;b" FROM t'],
    ['a quoted identifier spelling a forbidden word', 'SELECT "drop" FROM t'],
    ['a backtick-quoted identifier containing a semicolon', 'SELECT `a;b` FROM t'],
    ['a line comment carrying a statement separator', 'SELECT 1 -- ; DROP TABLE t'],
    ['a block comment carrying a statement separator', 'SELECT /* ; DROP TABLE t */ 1'],
    [
      'a nested block comment carrying a statement separator',
      'SELECT /* outer /* nested ; */ still */ 1',
    ],
    ['a dollar-quoted string carrying a separator and keyword', 'SELECT $$; DROP TABLE t$$'],
    [
      'a tagged dollar-quoted string carrying a separator and keyword',
      'SELECT $tag$; DELETE FROM t$tag$',
    ],
    ['doubled single quotes inside a string literal', "SELECT 'it''s; fine'"],
    ['doubled double quotes inside a quoted identifier', 'SELECT "a"";b" FROM t'],
  ]

  it.each(LEXICAL_AWARE_QUERIES)('ignores injection inside %s', (_label, sql) => {
    expect(accepts(sql), `${_label}: ${sql}`).toBe(true)
  })
})

describe('classifyVerbatimSql: refusals (fail closed)', () => {
  it('refuses empty text', () => {
    expect(refusal('')).toBe('empty')
    expect(refusal('   \n -- comment only\n')).toBe('empty')
  })

  it('refuses multi-statement text', () => {
    expect(refusal('SELECT 1; SELECT 2')).toBe('multi-statement')
    expect(refusal('SELECT 1; DROP TABLE t')).toBe('multi-statement')
  })

  it('refuses a leading keyword outside the read allowlist', () => {
    expect(refusal('INSERT INTO t VALUES (1)')).toBe('not-a-read-statement')
    expect(refusal('EXPLAIN SELECT 1')).toBe('not-a-read-statement')
    expect(refusal('SHOW TABLES')).toBe('not-a-read-statement')
    // UNPIVOT requires INTO (a side-effect keyword), so it is not in the
    // allowlist — fail closed rather than special-casing the grammar.
    expect(refusal('UNPIVOT t ON a, b INTO NAME n VALUE v')).toBe('not-a-read-statement')
  })

  it('refuses forbidden keywords anywhere in a single statement', () => {
    expect(refusal('WITH x AS (DELETE FROM t RETURNING 1) SELECT * FROM x')).toBe(
      'forbidden-keyword',
    )
    expect(refusal('SELECT * INTO new_table FROM t')).toBe('forbidden-keyword')
    expect(refusal('SELECT 1 CALL f()')).toBe('forbidden-keyword')
  })

  it('retains every reviewed forbidden keyword and refuses the live set', () => {
    // The REVIEWED list is independent of the live set, so removing an entry
    // from the set fails this pin; each reviewed keyword is also probed.
    for (const keyword of REVIEWED_FORBIDDEN_KEYWORDS) {
      expect(FORBIDDEN_KEYWORDS.has(keyword), keyword).toBe(true)
      expect(refusal(`WITH x AS (SELECT 1) ${keyword} z`), keyword).toBe('forbidden-keyword')
    }
    // The probe is a valid read statement whose only defect is the bare
    // keyword; the leading WITH keeps the read-allowlist branch from
    // shadowing the keyword branch. Iterating the exported set means a new
    // keyword cannot be added without a covering pin.
    for (const keyword of FORBIDDEN_KEYWORDS) {
      expect(refusal(`WITH x AS (SELECT 1) ${keyword} z`), keyword).toBe('forbidden-keyword')
    }
  })

  it('refuses unterminated lexemes', () => {
    expect(refusal("SELECT 'unterminated")).toBe('unterminated-quote')
    expect(refusal('SELECT "unterminated')).toBe('unterminated-quote')
    expect(refusal('SELECT 1 /* unterminated')).toBe('unterminated-comment')
    expect(refusal('SELECT $$unterminated')).toBe('unterminated-dollar-quote')
  })

  it('refuses unbalanced parentheses (trailing garbage)', () => {
    expect(refusal('SELECT (1')).toBe('unbalanced-parens')
    expect(refusal('SELECT 1)')).toBe('unbalanced-parens')
    expect(refusal('SELECT (1))')).toBe('unbalanced-parens')
  })

  it('never throws on hostile non-string input', () => {
    for (const value of [123, null, undefined, {}, [], true]) {
      expect(() => classifyVerbatimSql(value as unknown as string)).not.toThrow()
      expect(classifyVerbatimSql(value as unknown as string).ok).toBe(false)
    }
  })
})
