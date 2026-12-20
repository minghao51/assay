import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * Telemetry is injected at build time (design §8.1/OQ6). The stock source
 * build leaves every input unset, so the endpoint is empty and the app is
 * inert (R6). `ASSAY_NO_TELEMETRY` set to any non-empty value is a build-time
 * hard off with no runtime override; `ASSAY_TELEMETRY_ENDPOINT` / `_TOKEN`
 * configure the self-hosted collector. These are inlined with `define` so the
 * browser bundle carries no `process.env` reference.
 */
function readAppVersion(): string {
  try {
    const raw = readFileSync(new URL('./package.json', import.meta.url), 'utf8')
    const parsed = JSON.parse(raw) as { version?: unknown }
    return typeof parsed.version === 'string' && parsed.version !== '' ? parsed.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

const noTelemetry = process.env['ASSAY_NO_TELEMETRY']

/**
 * Static-hosting base path (ADR 0055). Defaults to `/` so every existing build
 * and test stays root-based; `ASSAY_WEB_BASE` is normalised to a leading and
 * trailing slash (e.g. `assay` or `/assay` → `/assay/`) because Vite expects
 * the public path prefix in that shape.
 */
export function normalizeWebBase(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? ''
  if (trimmed === '' || trimmed === '/') return '/'
  const leading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return leading.endsWith('/') ? leading : `${leading}/`
}

const webBase = normalizeWebBase(process.env['ASSAY_WEB_BASE'])

export default defineConfig({
  base: webBase,
  plugins: [react()],
  define: {
    __ASSAY_TELEMETRY_ENDPOINT__: JSON.stringify(process.env['ASSAY_TELEMETRY_ENDPOINT'] ?? ''),
    __ASSAY_TELEMETRY_TOKEN__: JSON.stringify(process.env['ASSAY_TELEMETRY_TOKEN'] ?? ''),
    __ASSAY_TELEMETRY_HARD_OFF__: JSON.stringify(noTelemetry !== undefined && noTelemetry !== ''),
    __ASSAY_APP_VERSION__: JSON.stringify(readAppVersion()),
  },
})
