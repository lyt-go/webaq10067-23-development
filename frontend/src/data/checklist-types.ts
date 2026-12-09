/**
 * 捆包检查清单 / 批量浏览器复验的领域类型。
 *
 * 设计要点（对应现场复查场景）：
 * - 清单条目按「生产发布」隔离：同一入口路径在两个发布下是不同条目，
 *   实际请求（VerifyRequest）以全局唯一请求号落盘，绝不按路径覆盖。
 * - 现场复核人「领用」生成领用单（ClaimRecord），条目与领用单绑定；
 *   复验请求始终携带 claimId，并发的下一版复验不能替掉之前已领取的请求。
 * - 每次执行都是追加的 VerifyRequest（含真实浏览器证据），已通过条目
 *   的原证据保持冻结、可随时复查；失败条目可在同一领用单内追加重测请求。
 */

export type VerifyKind = 'workbench-first-open' | 'atlas-first-open' | 'chunk-expand'

export type ItemStatus = 'unclaimed' | 'claimed' | 'running' | 'passed' | 'failed'

export type RequestState = 'running' | 'passed' | 'failed'

export type RunTrigger = 'batch' | 'manual' | 'retry' | 'auto'

export type ShardHealthState = 'up' | 'down'

/** 浏览器执行目标：路径与断言参数都在这里，执行器只负责真实访问。 */
export interface VerifyTarget {
  itemId: string
  releaseId: string
  version: string
  kind: VerifyKind
  /** 相对站点根的路径，例如 /chunk、/desk.html、/desk.html?shard=CHUN-0002&release=REL-CURRENT */
  path: string
  /** 期望在工作台首开看到的记录条数（四条记录） */
  expectedRowCount?: number
  /** 图册首开期望渲染出的文案片段 */
  expectedTexts?: string[]
  /** 展开的分片编号 */
  chunkCode?: string | null
  /** 期望捕获到的目标脚本名称片段（用于证据标记） */
  requiredScriptHint?: string
  /** 分片健康门控键（发布::分片） */
  healthKey?: string
}

/** 一条实际脚本传输证据（来自浏览器 ResourceTiming / 实际 fetch）。 */
export interface ScriptTransfer {
  url: string
  name: string
  initiatorType: string
  transferSize: number
  encodedBodySize: number
  decodedBodySize: number
  durationMs: number
  responseStatus?: number | null
  matched: boolean
  transferredAt: string
}

export interface EvidenceCheck {
  name: string
  ok: boolean
  detail: string
}

/** 一次浏览器复验的实际访问证据。 */
export interface VerifyOutcome {
  ok: boolean
  transport: 'iframe-dom' | 'fetch' | 'custom'
  executor: string
  finalUrl: string
  startedAt: string
  durationMs: number
  /** 展开后是否空白（没有任何详情内容） */
  blank: boolean
  /** 页面上实际渲染出的文本 */
  renderedText: string
  /** 工作台首开捕获到的记录行数 */
  rowCount?: number
  checks: EvidenceCheck[]
  scripts: ScriptTransfer[]
  userAgent?: string
  error?: string
}

/** 生产发布（同一次复查里可以有原发布与下一版两个发布）。 */
export interface ReviewRelease {
  id: string
  version: string
  label: string
  note?: string
  origin: 'seed' | 'manual'
  createdAt: string
}

/** 捆包检查清单条目 = 某个生产发布下的一个可领取浏览器入口。 */
export interface ChecklistItem {
  id: string
  releaseId: string
  version: string
  kind: VerifyKind
  /** 入口名称（图册首开 / 分片展开 / 工作台首开） */
  entryName: string
  /** 条目说明（关联分片、捆包等） */
  title: string
  chunkId: number | null
  chunkCode: string | null
  bundleName: string | null
  /** 实际访问路径（同一路径可在不同发布下重复出现） */
  path: string
  target: VerifyTarget
  status: ItemStatus
  /** 当前绑定的领用单 */
  claimId: string | null
  reviewer: string | null
  claimedAt: string | null
  /** 最近一次请求号（可能是 running/passed/failed） */
  latestRequestId: string | null
  /** 该条目全部请求号（追加，按时间顺序） */
  attemptIds: string[]
  /** 最近一次通过的请求号（原交付证据锚点） */
  passedRequestId: string | null
  createdAt: string
  updatedAt: string
}

/** 领用单：现场复核人一次领用的若干入口，原申请内重测都挂在这张单上。 */
export interface ClaimRecord {
  id: string
  reviewer: string
  itemIds: string[]
  createdAt: string
  status: 'active' | 'closed'
  note?: string
}

/** 实际复验请求 / 尝试（追加式，永不覆盖）。 */
export interface VerifyRequest {
  id: string
  claimId: string | null
  reviewer: string | null
  itemId: string
  releaseId: string
  version: string
  kind: VerifyKind
  path: string
  /** 作用域路径键：发布 + 入口 + 分片 + 路径，禁止只用 path 做键 */
  pathKey: string
  attemptNo: number
  trigger: RunTrigger
  state: RequestState
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  outcome: VerifyOutcome | null
  error: string | null
}

/** 清单持久化数据库（localStorage）。 */
export interface ChecklistDB {
  schema: number
  currentReviewer: string
  releases: ReviewRelease[]
  items: ChecklistItem[]
  claims: ClaimRecord[]
  requests: VerifyRequest[]
  /** 分片健康门控：`${releaseId}::${chunkCode}` -> up/down */
  health: Record<string, ShardHealthState>
  updatedAt: string
}

export interface RunItemResult {
  ok: boolean
  skipped?: boolean
  message: string
  item?: ChecklistItem
  request?: VerifyRequest
  outcome?: VerifyOutcome | null
}

export interface BatchRunResult {
  results: RunItemResult[]
  successCount: number
  failedCount: number
  skippedCount: number
}

export const CHECKLIST_STORAGE_KEY = 'perf-profile-desk:checklist-v1'
export const SHARD_HEALTH_STORAGE_KEY = 'perf-profile-desk:shard-health'
export const CHECKLIST_SCHEMA = 1
export const DEFAULT_RELEASE_ID = 'REL-CURRENT'
export const DEFAULT_RELEASE_VERSION = '1.2.1'
export const FOCAL_CHUNK_CODE = 'CHUN-0002'

export const ENTRY_KIND_LABELS: Record<VerifyKind, string> = {
  'workbench-first-open': '工作台首开',
  'atlas-first-open': '图册首开',
  'chunk-expand': '分片展开',
}

export const ITEM_STATUS_LABELS: Record<ItemStatus, string> = {
  unclaimed: '待领用',
  claimed: '已领用',
  running: '复验中',
  passed: '已通过',
  failed: '失败',
}

export const REQUEST_STATE_LABELS: Record<RequestState, string> = {
  running: '执行中',
  passed: '通过',
  failed: '失败',
}
