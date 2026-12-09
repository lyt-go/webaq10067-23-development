import {
  CHECKLIST_STORAGE_KEY,
  CHECKLIST_SCHEMA,
  type ChecklistDB,
} from './checklist-types'

/**
 * 捆包检查清单的本地持久化。
 * 与 data/local-store.ts 一样：浏览器里落 localStorage，
 * 非浏览器环境（Node 直跑领域逻辑）退化为内存存储。
 */

let memoryDB: ChecklistDB | null = null

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

export function readStoredDB(): ChecklistDB | null {
  if (!hasLocalStorage()) {
    return memoryDB ? clone(memoryDB) : null
  }
  const raw = window.localStorage.getItem(CHECKLIST_STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as ChecklistDB
    if (!parsed || parsed.schema !== CHECKLIST_SCHEMA || !Array.isArray(parsed.items)) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function writeStoredDB(db: ChecklistDB): void {
  const next: ChecklistDB = { ...db, updatedAt: new Date().toISOString() }
  memoryDB = clone(next)
  if (hasLocalStorage()) {
    window.localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(next))
  }
}

export function clearStoredDB(): void {
  memoryDB = null
  if (hasLocalStorage()) {
    window.localStorage.removeItem(CHECKLIST_STORAGE_KEY)
  }
}

export function checklistStorageKey(): string {
  return CHECKLIST_STORAGE_KEY
}

/** 把分片健康门控同步给图册夹具页面读取（同源 localStorage）。 */
export function syncShardHealthToFixture(health: Record<string, string>): void {
  if (!hasLocalStorage()) return
  try {
    window.localStorage.setItem('perf-profile-desk:shard-health', JSON.stringify(health))
  } catch {
    /* 存储不可用时忽略，执行器仍可通过注入 executor 控制结果 */
  }
}
