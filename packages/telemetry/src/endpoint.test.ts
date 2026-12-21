// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { isTelemetryEnabled, validateEndpoint, type EndpointValidation } from './index.js'

interface EndpointCase {
  readonly name: string
  readonly endpoint: unknown
  readonly expected: EndpointValidation
}

const ENDPOINT_CASES: readonly EndpointCase[] = [
  {
    name: 'missing: undefined',
    endpoint: undefined,
    expected: { ok: false, reason: 'missing' },
  },
  { name: 'missing: null', endpoint: null, expected: { ok: false, reason: 'missing' } },
  { name: 'missing: empty string', endpoint: '', expected: { ok: false, reason: 'missing' } },
  { name: 'missing: blank', endpoint: '   ', expected: { ok: false, reason: 'missing' } },
  { name: 'missing: non-string', endpoint: 42, expected: { ok: false, reason: 'missing' } },

  {
    name: 'malformed: not a url',
    endpoint: 'not a url',
    expected: { ok: false, reason: 'malformed' },
  },
  {
    name: 'malformed: scheme-only prefix',
    endpoint: '://x',
    expected: { ok: false, reason: 'malformed' },
  },
  {
    name: 'malformed: https without host',
    endpoint: 'https://',
    expected: { ok: false, reason: 'malformed' },
  },

  {
    name: 'unsupported-scheme: ftp',
    endpoint: 'ftp://example.com',
    expected: { ok: false, reason: 'unsupported-scheme' },
  },
  {
    name: 'unsupported-scheme: file',
    endpoint: 'file:///etc/passwd',
    expected: { ok: false, reason: 'unsupported-scheme' },
  },
  {
    name: 'unsupported-scheme: javascript',
    endpoint: 'javascript:alert(1)',
    expected: { ok: false, reason: 'unsupported-scheme' },
  },

  {
    name: 'https anywhere',
    endpoint: 'https://collector.example/ingest',
    expected: { ok: true, href: 'https://collector.example/ingest' },
  },
  {
    name: 'https case-insensitively normalized',
    endpoint: 'HTTPS://Example.COM',
    expected: { ok: true, href: 'https://example.com/' },
  },

  {
    name: 'http loopback: localhost',
    endpoint: 'http://localhost:8080',
    expected: { ok: true, href: 'http://localhost:8080/' },
  },
  {
    name: 'http loopback: 127.0.0.1',
    endpoint: 'http://127.0.0.1:9000',
    expected: { ok: true, href: 'http://127.0.0.1:9000/' },
  },
  {
    name: 'http loopback: [::1]',
    endpoint: 'http://[::1]:9000',
    expected: { ok: true, href: 'http://[::1]:9000/' },
  },

  {
    name: 'cleartext non-loopback: domain',
    endpoint: 'http://example.com',
    expected: { ok: false, reason: 'insecure-cleartext' },
  },
  {
    name: 'cleartext non-loopback: 0.0.0.0',
    endpoint: 'http://0.0.0.0:8080',
    expected: { ok: false, reason: 'insecure-cleartext' },
  },
  {
    name: 'cleartext non-loopback: sub.localhost',
    endpoint: 'http://sub.localhost',
    expected: { ok: false, reason: 'insecure-cleartext' },
  },
  {
    name: 'cleartext non-loopback: 127.0.0.2',
    endpoint: 'http://127.0.0.2',
    expected: { ok: false, reason: 'insecure-cleartext' },
  },

  {
    name: 'credentials: user and password',
    endpoint: 'https://user:pass@collector.example',
    expected: { ok: false, reason: 'credentials' },
  },
  {
    name: 'credentials: user only',
    endpoint: 'https://user@collector.example',
    expected: { ok: false, reason: 'credentials' },
  },
  {
    name: 'credentials: token on loopback http',
    endpoint: 'http://token@localhost:8080',
    expected: { ok: false, reason: 'credentials' },
  },
]

const ENABLED_CASES: readonly (readonly [string, unknown, boolean])[] = [
  ['https endpoint', 'https://collector.example', true],
  ['http loopback endpoint', 'http://localhost:8080', true],
  ['http non-loopback endpoint', 'http://example.com', false],
  ['undefined endpoint', undefined, false],
  ['empty endpoint', '', false],
]

describe('validateEndpoint — inert-by-default endpoint gate (design §8.2)', () => {
  it.each(ENDPOINT_CASES)('validates $name', ({ endpoint, expected }) => {
    expect(validateEndpoint(endpoint)).toEqual(expected)
  })

  it.each(ENABLED_CASES)('isTelemetryEnabled mirrors validation: %s', (name, endpoint, enabled) => {
    expect(isTelemetryEnabled(endpoint), name).toBe(enabled)
  })
})
