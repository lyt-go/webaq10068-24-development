import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
// 每次都从 localStorage 重新读取，避免另一个标签页写入后本页仍用旧的内存副本。
const STORAGE_KEY = 'script-guard-desk:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

// 工作台一次只打开一个模块，读取时只解析当前模块的数据，
// 不必在首屏把整份（可能含 450 条以上）登记全部反序列化。
function readStorage(key?: string): Record<string, EntryRow[]> {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {}
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    return {}
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    if (!parsed || typeof parsed !== 'object') return {}
    if (key === undefined) return parsed
    return { [key]: Array.isArray(parsed[key]) ? parsed[key] : [] }
  } catch {
    return {}
  }
}

/**
 * 首次打开才需要示例数据：播种逻辑单独一个 chunk，已有数据时（例如 450 条登记）
 * 首屏不必下载种子数据，查询能更快可用。
 */
export async function ensureSeeded(): Promise<void> {
  if (typeof window === 'undefined' || !window.localStorage) return
  if (window.localStorage.getItem(STORAGE_KEY)) return
  const { SEED_ROWS } = await import('./seed')
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clone(SEED_ROWS)))
}

export function allRows(): Record<string, EntryRow[]> {
  return readStorage()
}

export function listRows(key: string): EntryRow[] {
  return readStorage(key)[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  // 先读最新数据再合并，只覆盖本模块，不把别的标签页写的结果抹掉。
  const next = { ...allRows(), [key]: rows }
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export async function resetRows(key: string): Promise<EntryRow[]> {
  const { SEED_ROWS } = await import('./seed')
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}
