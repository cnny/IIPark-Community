// Orca 1.4.321 · src/main/provider-process/provider-json-record.ts · MIT (ORCA-LICENSE)
export function isProviderRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
