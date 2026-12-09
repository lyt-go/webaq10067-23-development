import { listRows } from '@/data/local-store'
import {
  clearStoredDB,
  readStoredDB,
  syncShardHealthToFixture,
  writeStoredDB,
} from '@/data/checklist-store'
import {
  applyReleaseClaim,
  buildInitialDB,
  buildReleaseDBAddition,
  buildRequestRecord,
  prepareClaim,
  selectBatchItems,
  syncReleaseCatalog,
  assertClaimOwnership,
} from '@/domain/reverify'
import { getBrowserExecutor, setBrowserExecutor, type BrowserExecutor } from './browser-verifier'
import type {
  BatchRunResult,
  ChecklistDB,
  ChecklistItem,
  ClaimRecord,
  RunItemResult,
  VerifyRequest,
  ShardHealthState,
} from '@/data/checklist-types'

/**
 * 捆包检查清单服务：所有状态流转统一在这里落盘。
 * 与 local-service.ts 的分工：entries 管登记记录，本服务管
 * 「领用 -> 真实浏览器复验 -> 证据落清单 -> 原单重测 / 证据复查」。
 */

function chunkRows() {
  return listRows('chunk')
}

function persist(db: ChecklistDB): ChecklistDB {
  writeStoredDB(db)
  syncShardHealthToFixture(db.health)
  return db
}

/** 读取清单；首次访问用当前拆包分片记录播种默认原发布目录。 */
export function loadChecklist(): ChecklistDB {
  const stored = readStoredDB()
  if (stored) return stored
  const seeded = buildInitialDB(chunkRows())
  return persist(seeded)
}

export function resetChecklist(): ChecklistDB {
  clearStoredDB()
  return loadChecklist()
}

export function saveCurrentReviewer(reviewer: string): ChecklistDB {
  const db = loadChecklist()
  db.currentReviewer = reviewer.trim()
  return persist(db)
}

/** 把最新分片记录同步到所有发布的目录（补新增分片入口，不动已有领用/证据）。 */
export function syncChecklist(): ChecklistDB {
  const db = loadChecklist()
  for (const release of db.releases) {
    const { added } = syncReleaseCatalog(db, release.id, chunkRows())
    db.items.push(...added)
  }
  return persist(db)
}

/** 登记同一次复查里到来的新生产发布（下一版），生成同路径但发布作用域独立的条目。 */
export function registerRelease(input: {
  version: string
  label?: string
  note?: string
}): { db: ChecklistDB; releaseId: string; itemIds: string[] } {
  const db = loadChecklist()
  const { release, items } = buildReleaseDBAddition(db, input, chunkRows())
  db.releases.push(release)
  db.items.push(...items)
  persist(db)
  return { db, releaseId: release.id, itemIds: items.map((item) => item.id) }
}

/** 现场复核人领用一个或多个入口，生成同一张领用单（同一次领用）。 */
export function claimItems(
  itemIds: string[],
  reviewer: string,
): { ok: boolean; message: string; claim?: ClaimRecord; db: ChecklistDB } {
  try {
    const db = loadChecklist()
    const { claim, items } = prepareClaim(db, itemIds, reviewer)
    for (const item of items) {
      item.status = 'claimed'
      item.claimId = claim.id
      item.reviewer = claim.reviewer
      item.claimedAt = claim.createdAt
      item.updatedAt = claim.createdAt
    }
    db.claims.push(claim)
    db.currentReviewer = claim.reviewer
    persist(db)
    return {
      ok: true,
      message: `已领用 ${items.length} 个入口，领用单 ${claim.id}（复核人：${claim.reviewer}）`,
      claim,
      db,
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '领用失败', db: loadChecklist() }
  }
}

/** 退回单个入口的领用绑定；历史请求与证据保留，再办需重新领用。 */
export function releaseItem(itemId: string): { ok: boolean; message: string; db: ChecklistDB } {
  const db = loadChecklist()
  try {
    applyReleaseClaim(db, itemId)
    persist(db)
    return { ok: true, message: '已退回领用，该入口需重新领用后才能复验', db }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '退回失败', db }
  }
}

/** 整张领用单退回。 */
export function releaseClaim(claimId: string): { ok: boolean; message: string; db: ChecklistDB } {
  const db = loadChecklist()
  const claim = db.claims.find((c) => c.id === claimId)
  if (!claim) return { ok: false, message: `领用单 ${claimId} 不存在`, db }
  for (const itemId of claim.itemIds) {
    const item = db.items.find((i) => i.id === itemId)
    if (item && item.claimId === claimId) applyReleaseClaim(db, itemId)
  }
  claim.status = 'closed'
  persist(db)
  return { ok: true, message: `领用单 ${claimId} 已退回，相关入口需重新领用`, db }
}

const inflight = new Map<string, Promise<RunItemResult>>()

export interface RunItemOptions {
  reviewer?: string
  claimId?: string
  trigger?: VerifyRequest['trigger']
  executor?: BrowserExecutor
  /** 已通过条目是否强制再跑（默认跳过，保护原交付证据） */
  force?: boolean
}

/**
 * 执行单个清单入口的真实浏览器复验。
 * 请求记录追加落盘；并发同一条目合并为同一次执行；
 * 跨发布的相同路径是不同条目/请求，互不覆盖。
 */
export function runItem(itemId: string, options: RunItemOptions = {}): Promise<RunItemResult> {
  const existing = inflight.get(itemId)
  if (existing) return existing

  const promise = executeItem(itemId, options).finally(() => {
    inflight.delete(itemId)
  })
  inflight.set(itemId, promise)
  return promise
}

async function executeItem(itemId: string, options: RunItemOptions): Promise<RunItemResult> {
  const db = loadChecklist()
  const item = db.items.find((i) => i.id === itemId)
  if (!item) return { ok: false, message: `清单条目 ${itemId} 不存在` }

  try {
    assertClaimOwnership(item, options.claimId)
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '领用归属校验失败', item }
  }

  if (options.reviewer?.trim() && item.reviewer !== options.reviewer.trim()) {
    return {
      ok: false,
      message: `入口由 ${item.reviewer} 领用，${options.reviewer} 不能替办该实际请求`,
      item,
    }
  }

  if (item.status === 'passed' && item.passedRequestId && !options.force) {
    return {
      ok: true,
      skipped: true,
      message: `「${item.entryName}」此前已通过，原浏览器证据 ${item.passedRequestId} 归档可照常交付，本次不重复执行`,
      item,
    }
  }

  const claim = db.claims.find((c) => c.id === item.claimId) ?? null
  const request = buildRequestRecord({
    db,
    item,
    claim,
    trigger: options.trigger ?? 'manual',
  })
  item.status = 'running'
  item.latestRequestId = request.id
  item.attemptIds.push(request.id)
  item.updatedAt = request.startedAt
  persist(db)

  const executor = options.executor ?? getBrowserExecutor()
  let outcome = null
  let failure: string | null = null
  const startedAt = Date.now()
  try {
    outcome = await executor.execute(item.target)
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }
  const durationMs = Date.now() - startedAt

  // 完成时重新读盘，避免与其他发布/标签页的并发写互相覆盖。
  const latest = loadChecklist()
  const storedRequest = latest.requests.find((r) => r.id === request.id) ?? request
  const latestItem = latest.items.find((i) => i.id === itemId)
  if (!latestItem) {
    return { ok: false, message: '复验完成但清单条目丢失', request: storedRequest, outcome }
  }

  storedRequest.state = outcome?.ok ? 'passed' : 'failed'
  storedRequest.finishedAt = new Date().toISOString()
  storedRequest.durationMs = durationMs
  storedRequest.outcome = outcome
  storedRequest.error = failure ?? outcome?.error ?? null
  if (!latest.requests.some((r) => r.id === storedRequest.id)) latest.requests.push(storedRequest)

  latestItem.status = storedRequest.state === 'passed' ? 'passed' : 'failed'
  latestItem.latestRequestId = storedRequest.id
  if (storedRequest.state === 'passed') {
    latestItem.passedRequestId = storedRequest.id
  }
  latestItem.updatedAt = storedRequest.finishedAt
  persist(latest)

  const ok = storedRequest.state === 'passed'
  return {
    ok,
    message: ok
      ? `「${latestItem.entryName}」浏览器复验通过，证据已落到清单（请求 ${storedRequest.id}）`
      : `「${latestItem.entryName}」浏览器复验失败：${storedRequest.error || '见证据明细'}（请求 ${storedRequest.id}）`,
    item: latestItem,
    request: storedRequest,
    outcome,
  }
}

/** 批量浏览器复验：按筛选选出已领用条目逐条真实执行；已通过条目默认保留原证据。 */
export async function batchReverify(
  filter: Parameters<typeof selectBatchItems>[1] = {},
  options: { executor?: BrowserExecutor; trigger?: VerifyRequest['trigger'] } = {},
): Promise<BatchRunResult> {
  const db = loadChecklist()
  const items = selectBatchItems(db, filter)
  const results: RunItemResult[] = []
  for (const item of items) {
    const result = await runItem(item.id, {
      reviewer: filter.reviewer,
      claimId: filter.claimId,
      trigger: options.trigger ?? 'batch',
      executor: options.executor,
    })
    results.push(result)
  }
  return {
    results,
    successCount: results.filter((r) => r.ok && !r.skipped).length,
    failedCount: results.filter((r) => !r.ok).length,
    skippedCount: results.filter((r) => r.skipped).length,
  }
}

/** 失败条目在原领用单内继续重测（同一次领用，新请求号，同一 claimId）。 */
export function retryItem(
  itemId: string,
  options: { reviewer?: string; executor?: BrowserExecutor } = {},
): Promise<RunItemResult> {
  const db = loadChecklist()
  const item = db.items.find((i) => i.id === itemId)
  if (!item) return Promise.resolve({ ok: false, message: `清单条目 ${itemId} 不存在` })
  if (!item.claimId) {
    return Promise.resolve({ ok: false, message: '该入口已退回领用，需重新领用后才能重测' })
  }
  if (item.status !== 'failed' && item.status !== 'claimed') {
    return Promise.resolve({ ok: false, message: `当前状态「${item.status}」不支持原单重测` })
  }
  return runItem(itemId, { ...options, trigger: 'retry' })
}

export function getAttempts(itemId: string): VerifyRequest[] {
  return loadChecklist()
    .requests.filter((r) => r.itemId === itemId)
    .sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
}

export function getRequest(requestId: string): VerifyRequest | undefined {
  return loadChecklist().requests.find((r) => r.id === requestId)
}

export function getItem(itemId: string): ChecklistItem | undefined {
  return loadChecklist().items.find((i) => i.id === itemId)
}

/** 复查某次请求的原始浏览器证据（默认取条目最近一次请求）。 */
export function getEvidence(
  itemId: string,
  requestId?: string,
): { item?: ChecklistItem; request?: VerifyRequest } {
  const db = loadChecklist()
  const item = db.items.find((i) => i.id === itemId)
  const request =
    (requestId ? db.requests.find((r) => r.id === requestId) : undefined) ??
    (item?.latestRequestId ? db.requests.find((r) => r.id === item.latestRequestId) : undefined)
  return { item, request }
}

/** 分片健康门控：现场演练/故障注入用；down 时图册展开真实失败，恢复后可原单重测。 */
export function setShardHealth(
  releaseId: string,
  chunkCode: string,
  state: ShardHealthState,
): ChecklistDB {
  const db = loadChecklist()
  db.health[`${releaseId}::${chunkCode}`] = state
  persist(db)
  return db
}

export function clearShardFaults(): ChecklistDB {
  const db = loadChecklist()
  db.health = {}
  persist(db)
  return db
}

export function getShardHealth(releaseId: string, chunkCode: string): ShardHealthState {
  const db = loadChecklist()
  return db.health[`${releaseId}::${chunkCode}`] ?? 'up'
}

export { setBrowserExecutor }

/** 浏览器控制台 / 外部复验脚本可调用的稳定门面。 */
export interface ChecklistFacade {
  version: string
  load: () => ChecklistDB
  reset: () => ChecklistDB
  sync: () => ChecklistDB
  registerRelease: typeof registerRelease
  claim: typeof claimItems
  releaseItem: typeof releaseItem
  releaseClaim: typeof releaseClaim
  runItem: typeof runItem
  batchReverify: typeof batchReverify
  retryItem: typeof retryItem
  getAttempts: typeof getAttempts
  getItem: typeof getItem
  getRequest: typeof getRequest
  getEvidence: typeof getEvidence
  setShardHealth: typeof setShardHealth
  clearShardFaults: typeof clearShardFaults
  setExecutor: typeof setBrowserExecutor
}

const facade: ChecklistFacade = {
  version: '1.0.0',
  load: loadChecklist,
  reset: resetChecklist,
  sync: syncChecklist,
  registerRelease,
  claim: claimItems,
  releaseItem,
  releaseClaim,
  runItem,
  batchReverify,
  retryItem,
  getAttempts,
  getItem,
  getRequest,
  getEvidence,
  setShardHealth,
  clearShardFaults,
  setExecutor: setBrowserExecutor,
}

declare global {
  interface Window {
    __BUNDLE_CHECKLIST__?: ChecklistFacade
    __REVERIFY__?: ChecklistFacade
  }
}

export function installChecklistFacade(): void {
  if (typeof window !== 'undefined') {
    window.__BUNDLE_CHECKLIST__ = facade
    window.__REVERIFY__ = facade
  }
}

installChecklistFacade()
