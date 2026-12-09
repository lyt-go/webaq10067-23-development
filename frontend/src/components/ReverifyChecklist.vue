<template>
  <section class="checklist-panel" data-testid="reverify-checklist">
    <header class="checklist-head">
      <div class="checklist-heading">
        <h3>捆包检查清单 · 批量浏览器复验</h3>
        <p class="checklist-sub">
          批量确认不再只登记状态：每条入口都由浏览器实际访问并留存脚本传输证据，复验状态落回清单；
          现场复核人先「领用」对应入口，再执行实际操作，失败项可在同一领用单内原单重测。
        </p>
      </div>
      <div class="checklist-toolbar">
        <label class="reviewer-field">
          <span>现场复核人</span>
          <input
            ref="reviewerInput"
            v-model="reviewer"
            data-testid="reviewer-name-input"
            placeholder="输入姓名，如：现场复核人"
            @change="saveReviewer"
          />
        </label>
        <button class="btn" type="button" data-testid="open-release-modal" @click="openReleaseModal">
          登记生产发布
        </button>
        <button
          class="btn primary"
          type="button"
          data-testid="batch-browser-reverify"
          :disabled="busy"
          @click="batchRun"
        >
          {{ busy ? '浏览器复验执行中…' : '批量浏览器复验' }}
        </button>
        <button class="btn ghost" type="button" data-testid="reset-checklist" @click="resetAll">
          重置清单
        </button>
      </div>
    </header>

    <p v-if="message" class="checklist-message" :class="`msg-${message.kind}`" data-testid="checklist-message">
      {{ message.text }}
    </p>

    <div class="claim-bar">
      <label class="select-all">
        <input type="checkbox" :checked="allSelected" @change="toggleSelectAll" />
        全选当前清单
      </label>
      <button
        class="btn primary small"
        type="button"
        data-testid="claim-selected"
        :disabled="!selectedIds.length || busy"
        @click="claimSelected"
      >
        领用所选（{{ selectedIds.length }}）
      </button>
      <span class="claim-hint">同一批勾选的入口会生成同一张领用单，后续重测仍在该领用单内办理。</span>
    </div>

    <div v-for="rel in db?.releases ?? []" :key="rel.id" class="release-group" :data-release-id="rel.id" :data-testid="`release-group-${rel.id}`">
      <div class="release-head">
        <span class="release-badge">{{ rel.label || '生产发布' }}</span>
        <strong class="release-version">版本 {{ rel.version }}</strong>
        <code class="release-id">{{ rel.id }}</code>
        <span class="release-count">{{ itemsOfRelease(rel.id).length }} 个入口</span>
        <button
          class="btn small"
          type="button"
          :data-testid="`claim-scene-${rel.id}`"
          data-scene-claim="1"
          @click="claimScene(rel)"
        >
          一键领用：图册首开 + 展开
        </button>
        <button class="link" type="button" :data-testid="`sync-release-${rel.id}`" @click="syncRelease(rel.id)">
          同步分片入口
        </button>
      </div>

      <div class="table-scroll">
        <table class="data-table checklist-table">
          <thead>
            <tr>
              <th class="col-check">领用</th>
              <th>入口（对应实际操作）</th>
              <th>复验状态 / 交付</th>
              <th>领用单</th>
              <th>最近实际请求</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in itemsOfRelease(rel.id)"
              :key="item.id"
              :data-testid="`checklist-row-${item.id}`"
              :data-entry-kind="item.kind"
              :data-release-id="item.releaseId"
              :data-chunk-code="item.chunkCode ?? ''"
              :data-status="item.status"
              :data-canonical="canonicalKey(item) ?? ''"
            >
              <td class="col-check">
                <input
                  type="checkbox"
                  :value="item.id"
                  v-model="selectedIds"
                  :data-testid="`select-${item.id}`"
                  :disabled="!!item.claimId && item.status !== 'unclaimed'"
                />
              </td>
              <td>
                <div class="entry-name">
                  {{ item.entryName }}
                  <span v-if="item.chunkCode" class="chunk-code">{{ item.chunkCode }}</span>
                </div>
                <div class="entry-title">{{ item.title }}</div>
                <a class="entry-path" :href="item.path" target="_blank" rel="noopener" :data-testid="`open-entry-${item.id}`">
                  {{ item.path }}
                </a>
              </td>
              <td>
                <span class="status-pill" :class="`status-${item.status}`">{{ statusLabel(item.status) }}</span>
                <span v-if="deliveryOf(item) === 'deliverable'" class="badge badge-ok" data-testid="delivery-deliverable">
                  可照常交付
                </span>
                <span v-else-if="deliveryOf(item) === 'blocked'" class="badge badge-bad" data-testid="delivery-blocked">
                  失败 · 可原单重测
                </span>
                <span v-else class="badge badge-muted">待办理</span>
              </td>
              <td>
                <template v-if="item.claimId">
                  <div class="reviewer-name">{{ item.reviewer }}</div>
                  <code class="claim-id" :data-testid="`claim-id-${item.id}`">{{ item.claimId }}</code>
                </template>
                <span v-else class="muted">未领用</span>
              </td>
              <td>
                <template v-if="latestRequest(item)">
                  <div class="req-line">
                    <span class="req-state" :class="`req-${latestRequest(item)!.state}`">{{ requestStateLabel(latestRequest(item)!.state) }}</span>
                    <span>{{ latestRequest(item)!.durationMs ?? '—' }}ms</span>
                  </div>
                  <code class="req-id">{{ latestRequest(item)!.id }}</code>
                  <div class="script-count">脚本传输 ×{{ latestRequest(item)!.outcome?.scripts?.length ?? 0 }}</div>
                </template>
                <span v-else class="muted">尚无实际请求</span>
              </td>
              <td class="row-actions checklist-actions">
                <button
                  v-if="item.status === 'unclaimed'"
                  class="btn primary small"
                  type="button"
                  :data-testid="tid('claim', item)"
                  @click="claimOne(item)"
                >
                  领用
                </button>
                <button
                  v-if="item.status === 'claimed' || item.status === 'failed'"
                  class="btn small"
                  type="button"
                  :data-testid="tid('run', item)"
                  :disabled="pendingId === item.id || busy"
                  @click="runOne(item)"
                >
                  {{ pendingId === item.id ? '复验中…' : '执行复验' }}
                </button>
                <button
                  v-if="item.status === 'failed'"
                  class="btn small retry-btn"
                  type="button"
                  :data-testid="tid('retry', item)"
                  :disabled="pendingId === item.id || busy"
                  @click="retryOne(item)"
                >
                  原单重测
                </button>
                <button
                  v-if="item.claimId"
                  class="link release-link"
                  type="button"
                  :data-testid="tid('release', item)"
                  @click="releaseOne(item)"
                >
                  退回领用
                </button>
                <button class="link" type="button" :data-testid="tid('evidence', item)" @click="openEvidence(item)">
                  复查证据
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="!db || !db.releases.length" class="empty-state">清单尚未生成，点击「同步分片入口」或重置清单。</div>

    <!-- 登记生产发布 -->
    <div v-if="showReleaseForm" class="modal-backdrop" data-testid="release-modal" @click.self="showReleaseForm = false">
      <form class="modal checklist-modal" @submit.prevent="submitRelease">
        <h3>登记同一次复查的生产发布</h3>
        <p class="modal-tip">下一版发布生成与原发布相同路径的独立清单条目与请求作用域，不会替用原发布已领取的实际请求。</p>
        <label class="create-field">
          <span>发布版本</span>
          <input v-model="releaseForm.version" data-testid="release-version" placeholder="如 1.2.2" required />
        </label>
        <label class="create-field">
          <span>发布标识</span>
          <input v-model="releaseForm.label" data-testid="release-label" placeholder="如 下一版复验" />
        </label>
        <label class="create-field">
          <span>备注</span>
          <input v-model="releaseForm.note" data-testid="release-note" placeholder="可选" />
        </label>
        <div class="page-actions modal-actions">
          <button class="btn" type="button" data-testid="cancel-release" @click="showReleaseForm = false">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-release">登记发布并生成清单</button>
        </div>
      </form>
    </div>

    <!-- 证据复查 -->
    <div v-if="evidenceItem" class="modal-backdrop" data-testid="evidence-modal" @click.self="closeEvidence">
      <div class="modal evidence-modal" role="dialog" aria-modal="true">
        <h3>实际浏览器复验证据 · {{ evidenceItem.entryName }}</h3>
        <p class="evidence-meta">
          <code>{{ evidenceItem.id }}</code> · 发布 {{ evidenceItem.releaseId }}（{{ evidenceItem.version }}） ·
          入口路径 <code>{{ evidenceItem.path }}</code>
        </p>

        <div v-if="evidenceRequests.length" class="attempt-tabs" role="tablist">
          <button
            v-for="req in evidenceRequests"
            :key="req.id"
            type="button"
            class="attempt-tab"
            :class="{ active: selectedRequestId === req.id }"
            :data-testid="`attempt-tab-${req.id}`"
            @click="selectedRequestId = req.id"
          >
            第 {{ req.attemptNo }} 次 · {{ triggerLabel(req.trigger) }} · {{ requestStateLabel(req.state) }}
          </button>
        </div>
        <p v-else class="muted">该入口还没有实际执行请求。</p>

        <div v-if="selectedRequest" class="evidence-body">
          <p class="evidence-request-line">
            请求号 <code data-testid="evidence-request-id">{{ selectedRequest.id }}</code>
            ｜领用单 <code>{{ selectedRequest.claimId ?? '—' }}</code>
            ｜复核人 {{ selectedRequest.reviewer ?? '—' }}
            ｜开始 {{ selectedRequest.startedAt }}
            ｜耗时 {{ selectedRequest.durationMs ?? '—' }}ms
            ｜执行器 {{ selectedRequest.outcome?.executor ?? '—' }}
          </p>
          <p v-if="selectedRequest.error" class="error-text" data-testid="evidence-error">{{ selectedRequest.error }}</p>

          <h4>访问校验</h4>
          <ul class="check-list">
            <li
              v-for="(check, index) in selectedRequest.outcome?.checks ?? []"
              :key="check.name + index"
              :class="check.ok ? 'check-ok' : 'check-bad'"
              :data-testid="`evidence-check-${index}`"
            >
              <span class="check-mark">{{ check.ok ? '✓' : '✗' }}</span>
              <span>{{ check.name }}：{{ check.detail }}</span>
            </li>
          </ul>

          <h4>实际脚本传输（{{ evidenceScripts.length }} 条，含原始传输字节与耗时）</h4>
          <div class="table-scroll script-scroll">
            <table class="data-table script-table">
              <thead>
                <tr><th>脚本 URL</th><th>发起类型</th><th>传输字节</th><th>编码字节</th><th>耗时ms</th><th>状态</th></tr>
              </thead>
              <tbody>
                <tr v-for="(script, index) in evidenceScripts" :key="script.url + index" :data-testid="`evidence-script-${index}`">
                  <td class="script-url">
                    {{ script.url }}
                    <span v-if="script.matched" class="badge badge-ok">目标脚本</span>
                  </td>
                  <td>{{ script.initiatorType }}</td>
                  <td>{{ script.transferSize }}</td>
                  <td>{{ script.encodedBodySize }}</td>
                  <td>{{ Math.round(script.durationMs) }}</td>
                  <td>{{ script.responseStatus ?? '—' }}</td>
                </tr>
                <tr v-if="!evidenceScripts.length">
                  <td colspan="6" class="empty-state">未捕获到脚本传输记录</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h4>浏览器实际渲染文本</h4>
          <pre class="rendered-text" data-testid="evidence-rendered">{{ selectedRequest.outcome?.renderedText || '（空白）' }}</pre>
        </div>

        <div class="page-actions modal-actions">
          <button class="btn primary" type="button" data-testid="close-evidence" @click="closeEvidence">关闭</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import {
  batchReverify,
  claimItems,
  getAttempts,
  loadChecklist,
  registerRelease,
  releaseItem as releaseItemService,
  resetChecklist,
  retryItem,
  runItem,
  saveCurrentReviewer,
  syncChecklist,
} from '@/api/checklist-service'
import {
  FOCAL_CHUNK_CODE,
  ITEM_STATUS_LABELS,
  REQUEST_STATE_LABELS,
  DEFAULT_RELEASE_ID,
  type ChecklistDB,
  type ChecklistItem,
  type ReviewRelease,
  type VerifyRequest,
} from '@/data/checklist-types'
import { deliveryOf } from '@/domain/reverify'

type MessageKind = 'ok' | 'err' | 'warn'
interface ChecklistMessage {
  kind: MessageKind
  text: string
}

const db = ref<ChecklistDB | null>(null)
const reviewer = ref('')
const reviewerInput = ref<HTMLInputElement | null>(null)
const selectedIds = ref<string[]>([])
const busy = ref(false)
const pendingId = ref<string | null>(null)
const message = ref<ChecklistMessage | null>(null)

const showReleaseForm = ref(false)
const releaseForm = ref({ version: '', label: '', note: '' })

const evidenceItem = ref<ChecklistItem | null>(null)
const evidenceRequests = ref<VerifyRequest[]>([])
const selectedRequestId = ref('')

const requestMap = computed(() => {
  const map = new Map<string, VerifyRequest>()
  for (const req of db.value?.requests ?? []) map.set(req.id, req)
  return map
})

const evidenceScripts = computed(() => {
  const req = evidenceRequests.value.find((r) => r.id === selectedRequestId.value)
  return req?.outcome?.scripts ?? []
})

const selectedRequest = computed<VerifyRequest | null>(
  () => evidenceRequests.value.find((r) => r.id === selectedRequestId.value) ?? null,
)

const allSelected = computed(() => {
  const claimable = (db.value?.items ?? []).filter((i) => i.status === 'unclaimed')
  return claimable.length > 0 && claimable.every((i) => selectedIds.value.includes(i.id))
})

function refresh(): void {
  db.value = loadChecklist()
  if (!reviewer.value && db.value.currentReviewer) reviewer.value = db.value.currentReviewer
}

function setMessage(kind: MessageKind, text: string): void {
  message.value = { kind, text }
}

function statusLabel(status: ChecklistItem['status']): string {
  return ITEM_STATUS_LABELS[status] ?? status
}

function requestStateLabel(state: VerifyRequest['state']): string {
  return REQUEST_STATE_LABELS[state] ?? state
}

function triggerLabel(trigger: VerifyRequest['trigger']): string {
  const labels: Record<VerifyRequest['trigger'], string> = {
    batch: '批量复验',
    manual: '单条复验',
    retry: '原单重测',
    auto: '自动执行',
  }
  return labels[trigger] ?? trigger
}

function itemsOfRelease(releaseId: string): ChecklistItem[] {
  return (db.value?.items ?? []).filter((item) => item.releaseId === releaseId)
}

function latestRequest(item: ChecklistItem): VerifyRequest | undefined {
  return item.latestRequestId ? requestMap.value.get(item.latestRequestId) : undefined
}

function canonicalKey(item: ChecklistItem): string | null {
  if (item.releaseId !== DEFAULT_RELEASE_ID) return null
  if (item.kind === 'workbench-first-open') return 'workbench-first-open'
  if (item.kind === 'atlas-first-open') return 'atlas-first-open'
  if (item.kind === 'chunk-expand' && item.chunkCode === FOCAL_CHUNK_CODE) return 'chunk-expand'
  return null
}

function tid(action: string, item: ChecklistItem): string {
  const key = canonicalKey(item)
  return key ? `${action}-${key}` : `${action}-${item.id}`
}

function saveReviewer(): void {
  if (reviewer.value.trim()) {
    db.value = saveCurrentReviewer(reviewer.value)
  }
}

function ensureReviewer(): string {
  const name = reviewer.value.trim()
  if (!name) {
    setMessage('err', '请先在左上角填写「现场复核人」姓名，再领用或执行复验')
    reviewerInput.value?.focus()
    throw new Error('reviewer required')
  }
  saveReviewer()
  return name
}

function toggleSelectAll(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  const claimable = (db.value?.items ?? []).filter((i) => i.status === 'unclaimed').map((i) => i.id)
  selectedIds.value = checked ? Array.from(new Set([...selectedIds.value, ...claimable])) : []
}

async function claimSelected(): Promise<void> {
  if (!selectedIds.value.length) return
  try {
    const name = ensureReviewer()
    const result = claimItems([...selectedIds.value], name)
    setMessage(result.ok ? 'ok' : 'err', result.message)
    if (result.ok) selectedIds.value = []
    refresh()
  } catch {
    /* 已在 ensureReviewer 提示 */
  }
}

function claimOne(item: ChecklistItem): void {
  try {
    const name = ensureReviewer()
    const result = claimItems([item.id], name)
    setMessage(result.ok ? 'ok' : 'err', result.message)
    refresh()
  } catch {
    /* 提示已给出 */
  }
}

function sceneItems(rel: ReviewRelease): ChecklistItem[] {
  const items = itemsOfRelease(rel.id)
  const atlas = items.find((i) => i.kind === 'atlas-first-open')
  const expand = items.find((i) => i.kind === 'chunk-expand' && i.chunkCode === FOCAL_CHUNK_CODE)
  return [atlas, expand].filter((i): i is ChecklistItem => !!i)
}

function claimScene(rel: ReviewRelease): void {
  const targets = sceneItems(rel)
  if (targets.length < 2) {
    setMessage('err', `发布 ${rel.version} 缺少图册首开或分片展开入口，请先同步清单`)
    return
  }
  try {
    const name = ensureReviewer()
    const result = claimItems(targets.map((i) => i.id), name)
    setMessage(result.ok ? 'ok' : 'err', result.message)
    refresh()
  } catch {
    /* 提示已给出 */
  }
}

async function runOne(item: ChecklistItem): Promise<void> {
  pendingId.value = item.id
  try {
    const name = reviewer.value.trim() || undefined
    const result = await runItem(item.id, { reviewer: name, trigger: 'manual' })
    setMessage(result.ok ? 'ok' : 'err', result.message)
    refresh()
    if (evidenceItem.value?.id === item.id) await openEvidence(item)
  } finally {
    pendingId.value = null
  }
}

async function retryOne(item: ChecklistItem): Promise<void> {
  pendingId.value = item.id
  try {
    const name = reviewer.value.trim() || undefined
    const result = await retryItem(item.id, { reviewer: name })
    setMessage(result.ok ? 'ok' : 'err', result.message)
    refresh()
    if (evidenceItem.value?.id === item.id) await openEvidence(item)
  } finally {
    pendingId.value = null
  }
}

async function batchRun(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const name = reviewer.value.trim()
    if (name) saveReviewer()
    const result = await batchReverify(name ? { reviewer: name } : {})
    const text = `批量浏览器复验完成：实际通过 ${result.successCount} 条，失败 ${result.failedCount} 条，已通过保留原证据跳过 ${result.skippedCount} 条`
    setMessage(result.failedCount > 0 ? 'warn' : 'ok', text)
    refresh()
  } catch (error) {
    setMessage('err', error instanceof Error ? error.message : '批量浏览器复验失败')
  } finally {
    busy.value = false
  }
}

function releaseOne(item: ChecklistItem): void {
  const result = releaseItemService(item.id)
  setMessage(result.ok ? 'ok' : 'err', result.message)
  refresh()
}

function openReleaseModal(): void {
  releaseForm.value = { version: '', label: '', note: '' }
  showReleaseForm.value = true
}

function submitRelease(): void {
  try {
    const result = registerRelease({ ...releaseForm.value })
    showReleaseForm.value = false
    setMessage('ok', `已登记生产发布 ${releaseForm.value.version}，并生成 ${result.itemIds.length} 个同路径清单入口（作用域独立）`)
    refresh()
  } catch (error) {
    setMessage('err', error instanceof Error ? error.message : '登记发布失败')
  }
}

function syncRelease(releaseId: string): void {
  db.value = syncChecklist()
  setMessage('ok', '已按当前拆包分片记录同步清单入口，已有领用与证据保持不变')
}

function resetAll(): void {
  if (typeof window !== 'undefined' && !window.confirm('确认重置捆包检查清单？领用单与复验证据都会清空并重新播种。')) return
  db.value = resetChecklist()
  selectedIds.value = []
  evidenceItem.value = null
  evidenceRequests.value = []
  setMessage('ok', '捆包检查清单已重置为初始场景')
}

async function openEvidence(item: ChecklistItem): Promise<void> {
  evidenceItem.value = item
  evidenceRequests.value = getAttempts(item.id)
  const fresh = loadChecklist().items.find((i) => i.id === item.id) ?? item
  evidenceItem.value = fresh
  selectedRequestId.value = fresh.latestRequestId ?? evidenceRequests.value[evidenceRequests.value.length - 1]?.id ?? ''
}

function closeEvidence(): void {
  evidenceItem.value = null
  evidenceRequests.value = []
  selectedRequestId.value = ''
}

function onStorage(): void {
  refresh()
}

onMounted(() => {
  refresh()
  window.addEventListener('storage', onStorage)
})

onUnmounted(() => {
  window.removeEventListener('storage', onStorage)
})

defineExpose({ batchRun, refresh })
</script>

<style scoped>
.checklist-panel {
  margin: 20px 0 8px;
  background: #fff;
  border: 1px solid #cfdbd5;
  border-radius: 12px;
  padding: 18px;
}
.checklist-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}
.checklist-heading h3 {
  margin: 0 0 6px;
  font-size: 18px;
  color: #173c32;
}
.checklist-sub {
  margin: 0;
  max-width: 720px;
  font-size: 12.5px;
  line-height: 1.7;
  color: #50665e;
}
.checklist-toolbar {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
.reviewer-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #50665e;
}
.reviewer-field input {
  min-height: 40px;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px 10px;
  font: inherit;
  min-width: 200px;
}
.checklist-toolbar .btn {
  min-height: 40px;
}
.btn.small {
  min-height: 32px;
  padding: 4px 10px;
  font-size: 12.5px;
}
.checklist-message {
  margin: 12px 0 0;
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.6;
}
.msg-ok { background: #ecfdf3; border: 1px solid #86efac; color: #166534; }
.msg-err { background: #fef2f2; border: 1px solid #fca5a5; color: #b42318; }
.msg-warn { background: #fffbeb; border: 1px solid #fcd34d; color: #92400e; }
.claim-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin: 14px 0 6px;
  padding: 10px 12px;
  background: #f2f5f0;
  border-radius: 8px;
  font-size: 13px;
  color: #344e40;
}
.select-all { display: flex; align-items: center; gap: 6px; }
.claim-hint { color: #64748b; font-size: 12px; }
.release-group {
  margin-top: 18px;
  border: 1px solid #d8e2db;
  border-radius: 10px;
  overflow: hidden;
}
.release-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 14px;
  background: #e6ede7;
}
.release-badge {
  background: #173c32;
  color: #dce9cc;
  border-radius: 999px;
  padding: 3px 12px;
  font-size: 12px;
  font-weight: 700;
}
.release-version { font-size: 14px; color: #192e27; }
.release-id { font-size: 11.5px; color: #50665e; background: #fff; border: 1px solid #cfdbd5; border-radius: 6px; padding: 2px 8px; }
.release-count { font-size: 12px; color: #50665e; }
.release-head .btn, .release-head .link { margin-left: auto; }
.release-head .link { margin-left: 0; }
.checklist-table { min-width: 980px; }
.col-check { width: 42px; text-align: center; }
.col-actions { min-width: 230px; }
.entry-name { font-weight: 700; color: #192e27; font-size: 13.5px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.chunk-code {
  font-family: "IBM Plex Mono", monospace;
  font-size: 11px;
  background: #eef2f7;
  border: 1px solid #d8dee6;
  border-radius: 5px;
  padding: 1px 7px;
  color: #344e40;
}
.entry-title { font-size: 12px; color: #64748b; margin: 3px 0; line-height: 1.5; max-width: 360px; }
.entry-path { font-size: 11.5px; color: #1f6feb; word-break: break-all; font-family: "IBM Plex Mono", monospace; }
.muted { color: #94a3b8; font-size: 12.5px; }
.status-pill {
  display: inline-block;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 700;
  margin-right: 6px;
}
.status-unclaimed { background: #eef2f7; color: #475569; }
.status-claimed { background: #e0e7ff; color: #3730a3; }
.status-running { background: #dbeafe; color: #1d4ed8; }
.status-passed { background: #dcfce7; color: #166534; }
.status-failed { background: #fee2e2; color: #991b1b; }
.badge {
  display: inline-block;
  border-radius: 5px;
  padding: 1px 8px;
  font-size: 11.5px;
  margin: 2px 4px 2px 0;
  white-space: nowrap;
}
.badge-ok { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
.badge-bad { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
.badge-muted { background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; }
.reviewer-name { font-size: 13px; font-weight: 700; color: #192e27; }
.claim-id, .req-id { font-size: 11px; color: #50665e; word-break: break-all; }
.req-line { display: flex; gap: 8px; align-items: center; font-size: 12px; }
.req-state { font-weight: 700; border-radius: 5px; padding: 1px 7px; }
.req-passed { background: #dcfce7; color: #166534; }
.req-failed { background: #fee2e2; color: #991b1b; }
.req-running { background: #dbeafe; color: #1d4ed8; }
.script-count { font-size: 11.5px; color: #64748b; margin-top: 2px; }
.checklist-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.retry-btn { border-color: #d97706; color: #b45309; }
.release-link { color: #b42318; }
.checklist-modal { width: min(520px, 100%); }
.modal-tip { font-size: 12.5px; color: #50665e; line-height: 1.7; background: #f2f5f0; padding: 8px 12px; border-radius: 8px; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.evidence-modal { width: min(920px, 100%); max-height: 90vh; overflow: auto; }
.evidence-meta { font-size: 12.5px; color: #50665e; line-height: 1.8; }
.attempt-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0 14px; }
.attempt-tab {
  border: 1px solid #cfdbd5;
  background: #fff;
  border-radius: 999px;
  padding: 6px 14px;
  font-size: 12.5px;
  cursor: pointer;
}
.attempt-tab.active { background: #173c32; border-color: #173c32; color: #dce9cc; font-weight: 700; }
.evidence-body h4 { margin: 16px 0 8px; font-size: 14px; color: #173c32; }
.evidence-request-line { font-size: 12.5px; color: #344e40; line-height: 1.9; background: #f6f8f7; border-radius: 8px; padding: 8px 12px; }
.check-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.check-list li { display: flex; gap: 8px; font-size: 13px; line-height: 1.6; padding: 6px 10px; border-radius: 6px; }
.check-ok { background: #f0fdf4; color: #166534; }
.check-bad { background: #fef2f2; color: #991b1b; }
.check-mark { font-weight: 700; }
.script-scroll { max-height: 260px; }
.script-table { min-width: 760px; font-size: 12px; }
.script-url { word-break: break-all; font-family: "IBM Plex Mono", monospace; }
.rendered-text {
  background: #1e293b;
  color: #e2e8f0;
  border-radius: 8px;
  padding: 12px 14px;
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 220px;
  overflow: auto;
  margin: 0;
}
@media (max-width: 720px) {
  .checklist-panel { padding: 12px; }
  .reviewer-field input { min-width: 0; width: 100%; }
  .checklist-toolbar { width: 100%; }
}
</style>
