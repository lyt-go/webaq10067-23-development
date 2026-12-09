import type { EntryRow } from '@/data/types'
import {
  DEFAULT_RELEASE_ID,
  DEFAULT_RELEASE_VERSION,
  ENTRY_KIND_LABELS,
  FOCAL_CHUNK_CODE,
  CHECKLIST_SCHEMA,
  type ChecklistDB,
  type ChecklistItem,
  type ClaimRecord,
  type ReviewRelease,
  type VerifyKind,
  type VerifyRequest,
  type VerifyTarget,
} from '@/data/checklist-types'

/** 生成带前缀的唯一号（时间 + 随机），不依赖第三方。 */
export function makeId(prefix: string): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase()
  return `${prefix}-${stamp}-${rand}`
}

export function nowIso(): string {
  return new Date().toISOString()
}

/** 清单条目稳定 id：发布 + 入口 + 分片，保证同发布重复同步不产生重复条目。 */
export function itemIdFor(releaseId: string, kind: VerifyKind, chunkCode?: string | null): string {
  return chunkCode ? `CLI:${releaseId}:${kind}:${chunkCode}` : `CLI:${releaseId}:${kind}`
}

/**
 * 实际请求的作用域键。
 * 关键：必须包含 releaseId 与条目维度，绝不能只按 path 建键，
 * 否则下一版发布的相同路径会覆盖原发布已领取的实际请求。
 */
export function pathKeyOf(input: {
  releaseId: string
  kind: VerifyKind
  chunkCode?: string | null
  path: string
}): string {
  return [input.releaseId, input.kind, input.chunkCode ?? '-', input.path].join('|')
}

export function canonicalPath(kind: VerifyKind, chunkCode?: string | null): string {
  if (kind === 'workbench-first-open') return '/chunk'
  if (kind === 'atlas-first-open') return '/desk.html'
  return `/desk.html?shard=${encodeURIComponent(chunkCode ?? FOCAL_CHUNK_CODE)}`
}

function buildTarget(
  release: ReviewRelease,
  kind: VerifyKind,
  chunk?: EntryRow,
): VerifyTarget {
  const chunkCode = chunk ? String(chunk['分片编号'] || '') : null
  const path = canonicalPath(kind, chunkCode)
  const target: VerifyTarget = {
    itemId: itemIdFor(release.id, kind, kind === 'chunk-expand' ? chunkCode : null),
    releaseId: release.id,
    version: release.version,
    kind,
    path,
  }
  if (kind === 'workbench-first-open') {
    // 同一次生产发布下，工作台首开示例数据恰有四条拆包分片记录。
    target.expectedRowCount = 4
    target.expectedTexts = ['拆包分片']
    target.requiredScriptHint = 'main'
  }
  if (kind === 'atlas-first-open') {
    target.expectedTexts = ['北坡', '山脊', '东谷']
    target.requiredScriptHint = 'profile'
  }
  if (kind === 'chunk-expand') {
    target.chunkCode = chunkCode
    target.requiredScriptHint = 'shard'
    target.healthKey = `${release.id}::${chunkCode}`
  }
  return target
}

function buildItem(release: ReviewRelease, kind: VerifyKind, chunk?: EntryRow): ChecklistItem {
  const chunkCode = chunk ? String(chunk['分片编号'] || '') : null
  const target = buildTarget(release, kind, chunk)
  const id = target.itemId
  let entryName = ENTRY_KIND_LABELS[kind]
  let title = ''
  let chunkId: number | null = null
  let bundleName: string | null = null
  if (kind === 'workbench-first-open') {
    title = '工作台拆包分片首开，核对四条记录与工作台脚本传输'
  } else if (kind === 'atlas-first-open') {
    title = '现场路线图册打开并点击「查看沿线剖面」，加载图册脚本'
  } else {
    chunkId = chunk ? Number(chunk.id) || null : null
    bundleName = chunk ? String(chunk['所属捆包'] || '') : null
    title = `在图册中点击分片 ${chunkCode}（所属捆包：${bundleName || '—'}）后继续展开`
  }
  return {
    id,
    releaseId: release.id,
    version: release.version,
    kind,
    entryName,
    title,
    chunkId,
    chunkCode,
    bundleName,
    path: target.path,
    target,
    status: 'unclaimed',
    claimId: null,
    reviewer: null,
    claimedAt: null,
    latestRequestId: null,
    attemptIds: [],
    passedRequestId: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
}

/** 一个发布下的标准入口目录：工作台首开 + 图册首开 + 每个分片的展开。 */
export function buildCatalog(release: ReviewRelease, chunkRows: EntryRow[]): ChecklistItem[] {
  const items: ChecklistItem[] = [
    buildItem(release, 'workbench-first-open'),
    buildItem(release, 'atlas-first-open'),
  ]
  const chunks = chunkRows.filter((row) => String(row['分片编号'] || '').trim() !== '')
  for (const chunk of chunks.length ? chunks : []) {
    items.push(buildItem(release, 'chunk-expand', chunk))
  }
  return items
}

/** 初始清单：默认原发布（与 CHUN-0002 同版本 1.2.1），目录来自当前分片记录。 */
export function buildInitialDB(chunkRows: EntryRow[]): ChecklistDB {
  const release: ReviewRelease = {
    id: DEFAULT_RELEASE_ID,
    version: DEFAULT_RELEASE_VERSION,
    label: '原发布 · 当前生产',
    note: '同一次生产发布：工作台首开四条分片记录，图册可打开',
    origin: 'seed',
    createdAt: nowIso(),
  }
  return {
    schema: CHECKLIST_SCHEMA,
    currentReviewer: '',
    releases: [release],
    items: buildCatalog(release, chunkRows),
    claims: [],
    requests: [],
    health: {},
    updatedAt: nowIso(),
  }
}

/** 登记一个新的生产发布（如下一版复验），生成同路径、不同作用域的清单条目。 */
export function buildReleaseDBAddition(
  db: ChecklistDB,
  input: { version: string; label?: string; note?: string },
  chunkRows: EntryRow[],
): { release: ReviewRelease; items: ChecklistItem[] } {
  const version = input.version.trim()
  if (!version) throw new Error('生产发布版本号不能为空')
  const release: ReviewRelease = {
    id: makeId('REL'),
    version,
    label: input.label?.trim() || `生产发布 ${version}`,
    note: input.note?.trim() || '',
    origin: 'manual',
    createdAt: nowIso(),
  }
  const items = buildCatalog(release, chunkRows)
  return { release, items }
}

/**
 * 把当前分片记录同步进指定发布目录：
 * 已存在的条目（含领用/证据）原样保留，只补新分片入口。
 */
export function syncReleaseCatalog(
  db: ChecklistDB,
  releaseId: string,
  chunkRows: EntryRow[],
): { added: ChecklistItem[]; existing: ChecklistItem[] } {
  const release = db.releases.find((r) => r.id === releaseId)
  if (!release) throw new Error(`清单中没有发布 ${releaseId}`)
  const catalog = buildCatalog(release, chunkRows)
  const existingIds = new Set(db.items.filter((i) => i.releaseId === releaseId).map((i) => i.id))
  const added = catalog.filter((item) => !existingIds.has(item.id))
  const existing = catalog.filter((item) => existingIds.has(item.id))
  return { added, existing }
}

export type DeliveryState = 'pending' | 'deliverable' | 'blocked'

/** 条目交付辨别：已通过且有原通过请求 => 可照常交付；失败 => 需重测；其余待办。 */
export function deliveryOf(item: ChecklistItem): DeliveryState {
  if (item.status === 'passed' && item.passedRequestId) return 'deliverable'
  if (item.status === 'failed') return 'blocked'
  return 'pending'
}

/** 同一领用单内是否允许直接重测失败条目（原申请继续重测）。 */
export function canRetryInSameClaim(item: ChecklistItem): boolean {
  return item.status === 'failed' && !!item.claimId
}

export function nextAttemptNo(db: ChecklistDB, itemId: string): number {
  return db.requests.filter((r) => r.itemId === itemId).length + 1
}

/** 领用校验：复核人非空、条目存在且尚未被其他领用单绑定。 */
export function prepareClaim(
  db: ChecklistDB,
  itemIds: string[],
  reviewer: string,
): { claim: ClaimRecord; items: ChecklistItem[] } {
  const name = reviewer.trim()
  if (!name) throw new Error('请先填写现场复核人姓名再领用')
  if (!itemIds.length) throw new Error('请至少选择一个清单入口')
  const items: ChecklistItem[] = []
  for (const id of itemIds) {
    const item = db.items.find((i) => i.id === id)
    if (!item) throw new Error(`清单条目 ${id} 不存在`)
    if (item.claimId && item.status !== 'unclaimed') {
      const claim = db.claims.find((c) => c.id === item.claimId)
      if (claim && claim.status === 'active') {
        throw new Error(`入口「${item.entryName}」已由 ${item.reviewer} 在领用单 ${item.claimId} 领用，不能重复领用`)
      }
    }
    items.push(item)
  }
  const claim: ClaimRecord = {
    id: makeId('CLM'),
    reviewer: name,
    itemIds: [...itemIds],
    createdAt: nowIso(),
    status: 'active',
  }
  return { claim, items }
}

/** 构造追加式实际请求记录（running 态，执行前先落盘）。 */
export function buildRequestRecord(input: {
  db: ChecklistDB
  item: ChecklistItem
  claim: ClaimRecord | null
  trigger: VerifyRequest['trigger']
}): VerifyRequest {
  const { db, item, claim, trigger } = input
  return {
    id: makeId('REQ'),
    claimId: claim?.id ?? item.claimId,
    reviewer: claim?.reviewer ?? item.reviewer,
    itemId: item.id,
    releaseId: item.releaseId,
    version: item.version,
    kind: item.kind,
    path: item.path,
    pathKey: pathKeyOf({ releaseId: item.releaseId, kind: item.kind, chunkCode: item.chunkCode, path: item.path }),
    attemptNo: nextAttemptNo(db, item.id),
    trigger,
    state: 'running',
    startedAt: nowIso(),
    finishedAt: null,
    durationMs: null,
    outcome: null,
    error: null,
  }
}

export interface BatchSelectionFilter {
  reviewer?: string
  claimId?: string
  releaseId?: string
  itemIds?: string[]
  /** 是否包含已通过条目（默认跳过，保留原交付证据） */
  includePassed?: boolean
}

/** 批量复验选条：默认只选已领用/失败中的条目，已通过条目保持原证据不重跑。 */
export function selectBatchItems(db: ChecklistDB, filter: BatchSelectionFilter = {}): ChecklistItem[] {
  let items = db.items.slice()
  if (filter.itemIds?.length) {
    const set = new Set(filter.itemIds)
    items = items.filter((i) => set.has(i.id))
  }
  if (filter.releaseId) items = items.filter((i) => i.releaseId === filter.releaseId)
  if (filter.claimId) items = items.filter((i) => i.claimId === filter.claimId)
  const reviewer = filter.reviewer?.trim()
  if (reviewer) items = items.filter((i) => i.reviewer === reviewer)
  return items.filter((item) => {
    if (item.status === 'unclaimed') return false
    if (item.status === 'running') return false
    if (item.status === 'passed' && !filter.includePassed) return false
    return true
  })
}

/** 并发安全断言：执行请求必须仍归属于条目当前绑定的领用单。 */
export function assertClaimOwnership(item: ChecklistItem, claimId?: string | null): void {
  if (!item.claimId) {
    throw new Error(`入口「${item.entryName}」尚未领用，请先从捆包检查清单领用对应入口`)
  }
  if (claimId && item.claimId !== claimId) {
    throw new Error(
      `领用单不匹配：入口当前归属 ${item.claimId}，不能用 ${claimId} 的请求替办`,
    )
  }
}

/** 退回单个入口的领用绑定：条目回到待领用，历史请求与证据保留；再次办理需重新领用。
 *  同一张领用单上若还有其他条目绑定，则领用单保持 active，仅移除该条目。 */
export function applyReleaseClaim(db: ChecklistDB, itemId: string): ChecklistItem {
  const item = db.items.find((i) => i.id === itemId)
  if (!item) throw new Error(`清单条目 ${itemId} 不存在`)
  if (item.claimId) {
    const claim = db.claims.find((c) => c.id === item.claimId)
    if (claim) {
      const stillBoundElsewhere = db.items.some(
        (i) => i.id !== itemId && i.claimId === claim.id,
      )
      claim.itemIds = claim.itemIds.filter((id) => id !== itemId)
      if (!stillBoundElsewhere && claim.itemIds.length === 0) claim.status = 'closed'
    }
  }
  item.claimId = null
  item.reviewer = null
  item.claimedAt = null
  if (item.status !== 'running') item.status = 'unclaimed'
  item.updatedAt = nowIso()
  return item
}
