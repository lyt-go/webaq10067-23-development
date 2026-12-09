// 图册「展开分片」时动态加载的分片脚本（真实浏览器脚本传输的目标之一）。
// 健康门控与清单服务共用 localStorage 键 perf-profile-desk:shard-health，
// 键形如 `${releaseId}::${chunkCode}`；也支持 window.__SHARD_HEALTH__ 注入。
// 发布分片暂时失效时 loadShardDetail 会抛错，图册展开区呈现空白/错误标记；
// 恢复为 up 后重新加载即可拿到展开内容（每次复验使用全新 iframe，模块缓存不影响重测）。

const HEALTH_STORAGE_KEY = 'perf-profile-desk:shard-health'

export class ShardUnavailableError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ShardUnavailableError'
  }
}

export function readShardHealth(releaseId, chunkCode) {
  try {
    const globals = globalThis.__SHARD_HEALTH__
    if (globals) {
      if (globals[`${releaseId}::${chunkCode}`] === 'down' || globals[chunkCode] === 'down') {
        return 'down'
      }
    }
    const raw = globalThis.localStorage?.getItem(HEALTH_STORAGE_KEY)
    if (raw) {
      const map = JSON.parse(raw)
      if (map[`${releaseId}::${chunkCode}`] === 'down' || map[chunkCode] === 'down') {
        return 'down'
      }
    }
  } catch {
    /* 门控读取失败按健康处理，避免误伤正常展开 */
  }
  return 'up'
}

const SHARD_CONTENT = {
  'CHUN-0001': {
    name: 'lodash 子集分片',
    rows: [
      ['分片编号', 'CHUN-0001'],
      ['所属捆包', 'vendor-utils'],
      ['分片尺寸', '128KB'],
      ['内容', 'lodash.throttle / debounce 子集'],
    ],
  },
  'CHUN-0002': {
    name: '商品图册图片组件分片',
    rows: [
      ['分片编号', 'CHUN-0002'],
      ['所属捆包', 'product-detail'],
      ['分片尺寸', '512KB'],
      ['实际脚本', '/static/product-gallery.js'],
      ['现场状态', '展开正常（故障恢复后可重测）'],
    ],
  },
  'CHUN-0003': {
    name: '搜索结果分片',
    rows: [
      ['分片编号', 'CHUN-0003'],
      ['所属捆包', 'search-bundle'],
      ['分片尺寸', '64KB'],
      ['内容', '搜索结果列表组件'],
    ],
  },
  'CHUN-0004': {
    name: '公共组件分片',
    rows: [
      ['分片编号', 'CHUN-0004'],
      ['所属捆包', 'common-shared'],
      ['分片尺寸', '200KB'],
      ['内容', '跨页面共享组件'],
    ],
  },
}

export async function loadShardDetail({ chunkCode, releaseId = 'REL-CURRENT', segmentIndex = 0 } = {}) {
  // 模拟分片数据的真实传输耗时
  await new Promise((resolve) => setTimeout(resolve, 150))
  if (readShardHealth(releaseId, chunkCode) === 'down') {
    throw new ShardUnavailableError(`分片 ${chunkCode} 在发布 ${releaseId} 暂时失效，继续展开只有空白`)
  }
  const meta = SHARD_CONTENT[chunkCode] || {
    name: `分片 ${chunkCode}`,
    rows: [
      ['分片编号', chunkCode || '未知'],
      ['段序号', String(segmentIndex)],
      ['内容', '该分片的展开详情'],
    ],
  }
  return { chunkCode, releaseId, segmentIndex, loadedAt: new Date().toISOString(), ...meta }
}

export function renderShardDetail(container, detail) {
  const box = document.createElement('div')
  box.setAttribute('data-shard-detail', 'ok')
  box.dataset.chunk = detail.chunkCode || ''
  const title = document.createElement('strong')
  title.className = 'shard-detail-title'
  title.textContent = `${detail.chunkCode} · ${detail.name}`
  const dl = document.createElement('dl')
  dl.className = 'shard-detail-dl'
  for (const [key, value] of detail.rows || []) {
    const dt = document.createElement('dt')
    dt.textContent = key
    const dd = document.createElement('dd')
    dd.textContent = String(value)
    dl.append(dt, dd)
  }
  box.append(title, dl)
  container.replaceChildren(box)
}

export function renderShardError(container, message) {
  const box = document.createElement('div')
  box.setAttribute('data-shard-error', '1')
  box.className = 'shard-error'
  box.textContent = message || '分片展开失败：内容为空'
  container.replaceChildren(box)
}
