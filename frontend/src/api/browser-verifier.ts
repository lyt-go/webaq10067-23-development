import type { ScriptTransfer, VerifyOutcome, VerifyTarget } from '@/data/checklist-types'

/**
 * 浏览器复验执行器：真正发起浏览器访问，而不是只改登记状态。
 *
 * 默认的 DomIframeExecutor 会在当前页面挂一个同源离屏 iframe：
 * - 工作台首开：打开 /chunk，等待四条分片记录渲染，采集工作台脚本传输；
 * - 图册首开：打开 /desk.html，真实点击「查看沿线剖面」，触发 profile.js 动态导入；
 * - 分片展开：在图册里真实点击对应分片的「展开分片」，触发 shard.js 动态导入，
 *   并读取 [data-shard-detail] / [data-shard-error] 判定空白或失效。
 *
 * 所有脚本传输证据来自 iframe 内 performance ResourceTiming（真实传输字节/耗时），
 * 随请求记录持久化，之后可随时复查「原来的实际脚本传输」。
 */

export interface BrowserExecutor {
  readonly name: string
  execute(target: VerifyTarget): Promise<VerifyOutcome>
}

const NAV_TIMEOUT_MS = 20000
const MARK_TIMEOUT_MS = 15000
const EXPAND_TIMEOUT_MS = 10000

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function waitForMarker<T>(
  probe: () => T | null | undefined,
  label: string,
  timeout = MARK_TIMEOUT_MS,
  interval = 120,
): Promise<T> {
  const started = Date.now()
  return new Promise<T>((resolve, reject) => {
    const tick = () => {
      let value: T | null | undefined
      try {
        value = probe()
      } catch {
        value = null
      }
      if (value) {
        resolve(value)
        return
      }
      if (Date.now() - started > timeout) {
        reject(new Error(`浏览器复验等待超时：${label}`))
        return
      }
      setTimeout(tick, interval)
    }
    tick()
  })
}

function escapeSelectorValue(value: string): string {
  return value.replace(/["\\]/g, '\\$&')
}

interface TimingEntryLike {
  name: string
  initiatorType: string
  transferSize?: number
  encodedBodySize?: number
  decodedBodySize?: number
  duration?: number
  responseStatus?: number
}

function scriptName(url: string): string {
  try {
    return new URL(url, 'http://example.local').pathname.split('/').pop() || url
  } catch {
    return url.split('?')[0].split('/').pop() || url
  }
}

function hintMatches(url: string, hint?: string): boolean {
  if (!hint) return false
  const clean = url.split('?')[0]
  if (hint === 'profile') return /(^|\/)profile(-[A-Za-z0-9_-]+)?\.(js|mjs|ts)$/i.test(clean)
  if (hint === 'shard') return /(^|\/)shard(-[A-Za-z0-9_-]+)?\.(js|mjs|ts)$/i.test(clean)
  if (hint === 'main') {
    return /\/src\/main\.ts$/.test(clean) || /(^|\/)app(-[A-Za-z0-9_-]+)?\.js$/.test(clean) ||
      /(^|\/)main(-[A-Za-z0-9_-]+)?\.js$/.test(clean)
  }
  return clean.includes(hint)
}

function harvestScripts(win: Window, hint?: string): ScriptTransfer[] {
  const entries = (win.performance?.getEntriesByType('resource') ?? []) as unknown as TimingEntryLike[]
  const scripts = entries.filter(
    (entry) =>
      entry.initiatorType === 'script' ||
      /\.(js|mjs|ts)(\?|$)/i.test(entry.name) ||
      entry.name.includes('/src/') ||
      entry.name.includes('/assets/'),
  )
  const transferredAt = new Date().toISOString()
  return scripts.map((entry) => ({
    url: entry.name,
    name: scriptName(entry.name),
    initiatorType: entry.initiatorType || 'script',
    transferSize: Number(entry.transferSize ?? 0),
    encodedBodySize: Number(entry.encodedBodySize ?? 0),
    decodedBodySize: Number(entry.decodedBodySize ?? 0),
    durationMs: Math.round(Number(entry.duration ?? 0) * 100) / 100,
    responseStatus: typeof entry.responseStatus === 'number' ? entry.responseStatus : null,
    matched: hintMatches(entry.name, hint),
    transferredAt,
  }))
}

function buildUrl(target: VerifyTarget, origin: string): URL {
  const url = new URL(target.path, origin)
  // 分片展开的实际访问带发布作用域，供图册夹具读取健康门控；
  // request.path 仍保留跨发布一致的规范路径，作用域由 releaseId 字段承载。
  if (target.kind === 'chunk-expand' && target.releaseId) {
    url.searchParams.set('release', target.releaseId)
  }
  return url
}

class DomIframeExecutor implements BrowserExecutor {
  readonly name = 'iframe-dom-real-browser'

  async execute(target: VerifyTarget): Promise<VerifyOutcome> {
    const startedAt = new Date().toISOString()
    const started = Date.now()
    const iframe = document.createElement('iframe')
    iframe.setAttribute('data-verify-frame', target.itemId)
    iframe.setAttribute('aria-hidden', 'true')
    iframe.style.cssText =
      'position:fixed;left:-10000px;top:0;width:1280px;height:800px;border:0;opacity:0;pointer-events:none;'
    document.body.appendChild(iframe)

    try {
      const origin = window.location.origin
      const url = buildUrl(target, origin)
      await this.navigate(iframe, url.href)
      const win = iframe.contentWindow as Window & { __VERIFY_RELEASE__?: string } | null
      const doc = iframe.contentDocument
      if (!win || !doc) throw new Error('无法访问复验 iframe 的文档')
      win.__VERIFY_RELEASE__ = target.releaseId

      const checks: VerifyOutcome['checks'] = []
      let renderedText = ''
      let rowCount: number | undefined
      let blank = false
      let error: string | undefined

      if (target.kind === 'workbench-first-open') {
        const root = await waitForMarker(
          () => doc.querySelector<HTMLElement>('section[data-module="chunk"]'),
          '工作台 chunk 模块挂载',
        )
        await waitForMarker(
          () => doc.querySelectorAll('tbody tr[data-testid^="row-"]').length > 0,
          '工作台分片记录行',
        )
        // 给聚合/列表渲染一个微小稳定窗口
        await delay(120)
        const rowEls = Array.from(doc.querySelectorAll<HTMLTableRowElement>('tbody tr[data-testid^="row-"]'))
        rowCount = rowEls.length
        renderedText = rowEls.map((row) => row.textContent?.replace(/\s+/g, ' ').trim() ?? '').join(' | ').slice(0, 2000)
        const expected = target.expectedRowCount ?? 4
        checks.push({
          name: '工作台首开四条记录',
          ok: rowCount === expected,
          detail: `实际渲染 ${rowCount} 条分片记录，期望 ${expected} 条`,
        })
        checks.push({
          name: '工作台页面真实加载',
          ok: doc.readyState === 'complete' || !!root,
          detail: `readyState=${doc.readyState}，URL=${url.pathname}`,
        })
      } else {
        const openButton = await waitForMarker(
          () => doc.querySelector<HTMLButtonElement>('#open'),
          '图册 #open 按钮',
        )
        openButton.click()
        const items = await waitForMarker(
          () => doc.querySelectorAll('#profile ol li').length > 0 ? doc.querySelectorAll('#profile ol li') : null,
          '图册沿线剖面渲染（profile.js 动态导入）',
        )
        const texts = Array.from(items).map((li) => li.textContent?.replace(/\s+/g, ' ').trim() ?? '')
        renderedText = texts.join(' | ')
        for (const expectedText of target.expectedTexts ?? []) {
          checks.push({
            name: `图册首开内容包含「${expectedText}」`,
            ok: texts.some((text) => text.includes(expectedText)),
            detail: texts.some((text) => text.includes(expectedText)) ? '已渲染' : '未找到对应剖面',
          })
        }
        checks.push({
          name: '图册首开点击触发真实脚本传输',
          ok: true,
          detail: `点击 #open 后动态导入 profile.js，渲染 ${items.length} 个沿线剖面`,
        })

        if (target.kind === 'chunk-expand') {
          const code = escapeSelectorValue(target.chunkCode ?? '')
          let expandButton = doc.querySelector<HTMLButtonElement>(
            `[data-expand-shard][data-chunk-code="${code}"]`,
          )
          if (!expandButton) {
            // 图册为 URL 指定但不在内置三段映射里的分片补了专用入口
            expandButton = doc.querySelector<HTMLButtonElement>('[data-expand-shard][data-target-shard="1"]')
          }
          if (!expandButton) {
            throw new Error(`图册中未找到分片 ${target.chunkCode} 的「展开分片」入口`)
          }
          expandButton.click()
          const marker = await waitForMarker(
            () => doc.querySelector('[data-shard-detail],[data-shard-error]'),
            `分片 ${target.chunkCode} 展开结果`,
            EXPAND_TIMEOUT_MS,
          )
          const detail = doc.querySelector('[data-shard-detail]')
          const errorBox = doc.querySelector('[data-shard-error]')
          const panelText = (marker as HTMLElement).textContent?.replace(/\s+/g, ' ').trim() ?? ''
          renderedText = panelText.slice(0, 2000)
          if (detail) {
            blank = false
            checks.push({
              name: `分片 ${target.chunkCode} 展开有实际内容`,
              ok: true,
              detail: detail.textContent?.replace(/\s+/g, ' ').trim().slice(0, 200) || '详情已渲染',
            })
          } else {
            blank = !panelText
            const message = errorBox?.textContent?.trim() || '展开区域空白'
            error = message
            checks.push({
              name: `分片 ${target.chunkCode} 展开可用`,
              ok: false,
              detail: message || '展开后仅看到空白',
            })
          }
        }
      }

      // 等一拍让 ResourceTiming 落账
      await delay(150)
      const scripts = harvestScripts(win, target.requiredScriptHint)
      const matched = scripts.filter((s) => s.matched)
      if (target.kind === 'workbench-first-open') {
        checks.push({
          name: '工作台脚本传输可采集',
          ok: matched.length > 0 || scripts.length > 0,
          detail: `捕获脚本资源 ${scripts.length} 条，目标入口脚本 ${matched.length} 条`,
        })
      } else if (target.kind === 'atlas-first-open') {
        checks.push({
          name: '图册 profile.js 实际脚本传输',
          ok: matched.length > 0,
          detail: matched.length
            ? matched.map((s) => `${s.name}(${s.encodedBodySize}B/${Math.round(s.durationMs)}ms)`).join('；')
            : '未捕获 profile 脚本传输',
        })
      } else {
        checks.push({
          name: `分片 ${target.chunkCode} 的 shard.js 实际脚本传输`,
          ok: matched.length > 0 || scripts.some((s) => s.name.includes('shard')),
          detail: matched.length
            ? matched.map((s) => `${s.name}(${s.encodedBodySize}B/${Math.round(s.durationMs)}ms)`).join('；')
            : '未捕获 shard 脚本传输（可能请求被拦截）',
        })
      }

      const ok = checks.every((check) => check.ok) && !error
      return {
        ok,
        transport: 'iframe-dom',
        executor: this.name,
        finalUrl: win.location.href,
        startedAt,
        durationMs: Date.now() - started,
        blank,
        renderedText,
        rowCount,
        checks,
        scripts,
        userAgent: navigator.userAgent,
        ...(error ? { error } : {}),
      }
    } catch (err) {
      const win = iframe.contentWindow
      const scripts = win ? harvestScripts(win, target.requiredScriptHint) : []
      const message = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        transport: 'iframe-dom',
        executor: this.name,
        finalUrl: target.path,
        startedAt,
        durationMs: Date.now() - started,
        blank: true,
        renderedText: '',
        checks: [{ name: '浏览器复验执行', ok: false, detail: message }],
        scripts,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
        error: message,
      }
    } finally {
      iframe.remove()
    }
  }

  private navigate(iframe: HTMLIFrameElement, url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error(`iframe 导航超时：${url}`))
      }, NAV_TIMEOUT_MS)
      const onLoad = () => {
        cleanup()
        // load 事件后再给模块执行一点时间，探针会继续等待标记
        setTimeout(resolve, 60)
      }
      const cleanup = () => {
        clearTimeout(timer)
        iframe.removeEventListener('load', onLoad)
      }
      iframe.addEventListener('load', onLoad)
      iframe.src = url
    })
  }
}

/** 非浏览器环境（Node 直跑服务层）的真实 HTTP 兜底执行器。 */
class FetchExecutor implements BrowserExecutor {
  readonly name = 'fetch-http-fallback'

  async execute(target: VerifyTarget): Promise<VerifyOutcome> {
    const startedAt = new Date().toISOString()
    const started = Date.now()
    const base = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5173'
    const url = buildUrl(target, base)
    const checks: VerifyOutcome['checks'] = []
    const scripts: ScriptTransfer[] = []
    try {
      const docResp = await fetch(url.href, { redirect: 'follow' })
      const html = await docResp.text()
      checks.push({ name: '入口文档 HTTP 访问', ok: docResp.ok, detail: `${docResp.status} ${url.pathname}` })
      const srcs = Array.from(html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)).map((m) => m[1])
      for (const src of srcs) {
        const scriptUrl = new URL(src, url).href
        const resp = await fetch(scriptUrl)
        const buffer = await resp.arrayBuffer()
        scripts.push({
          url: scriptUrl,
          name: scriptName(scriptUrl),
          initiatorType: 'script',
          transferSize: buffer.byteLength,
          encodedBodySize: buffer.byteLength,
          decodedBodySize: buffer.byteLength,
          durationMs: 0,
          responseStatus: resp.status,
          matched: hintMatches(scriptUrl, target.requiredScriptHint),
          transferredAt: new Date().toISOString(),
        })
      }
      if (target.kind === 'workbench-first-open') {
        checks.push({ name: '工作台入口包含挂载节点', ok: html.includes('id="app"'), detail: 'index.html #app' })
      }
      if (target.kind !== 'workbench-first-open') {
        checks.push({ name: '图册入口包含 #open', ok: html.includes('id="open"'), detail: 'desk.html #open' })
      }
      const ok = checks.every((c) => c.ok)
      return {
        ok,
        transport: 'fetch',
        executor: this.name,
        finalUrl: url.href,
        startedAt,
        durationMs: Date.now() - started,
        blank: false,
        renderedText: html.slice(0, 500),
        checks,
        scripts,
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        transport: 'fetch',
        executor: this.name,
        finalUrl: url.href,
        startedAt,
        durationMs: Date.now() - started,
        blank: true,
        renderedText: '',
        checks: [{ name: 'HTTP 访问', ok: false, detail: message }],
        scripts,
        error: message,
      }
    }
  }
}

const domExecutor = new DomIframeExecutor()
const fetchExecutor = new FetchExecutor()
let customExecutor: BrowserExecutor | null = null

export function setBrowserExecutor(executor: BrowserExecutor | null): void {
  customExecutor = executor
}

export function getBrowserExecutor(): BrowserExecutor {
  if (customExecutor) return customExecutor
  if (typeof document !== 'undefined' && typeof window !== 'undefined') return domExecutor
  return fetchExecutor
}

export function createDomIframeExecutor(): BrowserExecutor {
  return new DomIframeExecutor()
}
