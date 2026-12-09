# 性能剖析分析台

登记性能剖析剖面，核对操作前后的资源传输时间序列及脚本加载差异。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 剖析剖面 | `profile` | 剖析剖面 | 剖面名称、采集时刻、页面URL |
| 资源捆包 | `bundle` | 资源捆包 | 捆包名称、文件数量、总体积 |
| 拆包分片 | `chunk` | 拆包分片 | 分片编号、所属捆包、分片尺寸 |
| 加载时序 | `waterfall` | 加载时序 | 请求编号、资源路径、耗时毫秒 |
| 脚本开销 | `scriptcost` | 脚本开销 | 脚本路径、解析耗时、执行耗时 |
| 布局偏移 | `layout` | 布局偏移 | 偏移分数、触发元素、记录时刻 |
| 绘制事件 | `paint` | 绘制事件 | 事件类型、涉及元素、发生时刻 |
| 缓存策略 | `cache` | 缓存策略 | 资源路径、缓存命中、过期策略 |
| 预加载项 | `prefetch` | 预加载项 | 目标路径、预载策略、触发时机 |
| 字体加载 | `font` | 字体加载 | 字体名称、文件格式、加载耗时 |
| 图片加载 | `image` | 图片加载 | 图片路径、原始尺寸、压缩比 |
| 三方脚本 | `thirdparty` | 三方脚本 | 脚本来源、注入方式、加载后果 |
| DOM节点 | `dom` | DOM节点 | 节点标签、子节点数、渲染时刻 |
| 懒加载项 | `lazy` | 懒加载项 | 组件路径、可见阈值、触发滚动 |
| 摇树结果 | `tree` | 摇树结果 | 入口模块、移除导出、回收体积 |
| 性能报告 | `report` | 性能报告 | 报告标题、覆盖版本、生成时刻 |
| 性能基线 | `baseline` | 性能基线 | 基线版本、测量指标、基线数值 |
| 对比分析 | `compare` | 对比分析 | 基准剖面、目标剖面、差异比率 |

## 捆包检查清单与批量浏览器复验

拆包分片原有的「批量确认」只流转登记状态；新增的**捆包检查清单**（导航「捆包检查清单」，
路由 `/checklist`，同时内嵌在「拆包分片」「资源捆包」工作台底部）把浏览器实际访问证据落到清单：

- **清单入口按生产发布生成**：每个发布包含 `工作台首开`（打开 `/chunk` 核对四条分片记录并采集
  工作台脚本传输）、`图册首开`（打开根目录夹具 `desk.html`，真实点击 `#open` 触发 `profile.js`
  动态导入）、以及每个分片的 `分片展开`（在图册中点击对应「展开分片」，触发 `shard.js` 并渲染详情）。
- **领用（claim）**：现场复核人填写姓名后，可逐条「领用」、勾选「领用所选」，或用发布分组上的
  「一键领用：图册首开 + 展开」把同一次复查的两项绑到**同一张领用单**（`CLM-*`）。
- **批量浏览器复验**：执行器在页面内挂同源离屏 iframe 真实访问上述入口、真实点击与动态导入，
  从 iframe 的 `PerformanceResourceTiming` 采集每条脚本的 URL、传输/编码字节、耗时与状态，
  并校验渲染内容（四条记录、北坡/山脊/东谷、分片详情或空白错误）。每次执行生成追加式请求
  `REQ-*`，证据随请求持久化。
- **同一次领用的辨别**：已通过的首开冻结原请求与证据，标记「可照常交付」，批量时默认跳过、
  不重复执行；失败的展开可点「原单重测」，在**同一领用单**下追加新请求（attemptNo 递增，
  `claimId` 不变）。点「退回领用」后条目回到待领用，再次执行会被拒绝，必须**重新领用**
  （生成新领用单）。
- **多发布并发隔离**：同一复查可「登记生产发布」（如 1.2.1 原发布与 1.2.2 下一版）。
  条目 id 与请求作用域键都含 `releaseId`，即使两个发布的入口路径完全相同
  （`/desk.html`、`/desk.html?shard=CHUN-0002`），也是不同条目、不同请求号；下一版的并发
  复验不会替换或串写之前已领取的实际请求（请求记录只追加，条目只保存指针）。
- **证据复查**：每行「复查证据」打开证据弹窗，可切换该入口的每一次尝试，查看访问校验、
  原始脚本传输表与渲染文本；已跑完的工作台首开在任何后续操作后仍可复查它原来的脚本传输。

持久化与自动化接缝：

- 清单数据在浏览器 `localStorage` 键 `perf-profile-desk:checklist-v1`（与登记数据
  `perf-profile-desk:entries` 分离）；重置清单可清该键或调用门面 `reset()`。
- 图册分片故障门控键为 `perf-profile-desk:shard-health`，值形如
  `{"REL-CURRENT::CHUN-0002":"down"}`（也支持 `window.__SHARD_HEALTH__`）；
  `down` 时展开真实抛错并呈现 `[data-shard-error]`，恢复 `up` 后新复验（全新 iframe）即成功。
- 浏览器控制台或外部脚本可使用稳定门面 `window.__BUNDLE_CHECKLIST__`
  （别名 `window.__REVERIFY__`）：`load / reset / sync / registerRelease / claim /
  releaseItem / releaseClaim / runItem / batchReverify / retryItem / getAttempts / getItem /
  getRequest / getEvidence / setShardHealth / clearShardFaults / setExecutor`。
  服务层位于 `src/api/checklist-service.ts` 与 `src/api/browser-verifier.ts`，
  领域规则在 `src/domain/reverify.ts`，界面在 `src/components/ReverifyChecklist.vue`。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `perf-profile-desk:entries` 这一项，或调用 `resetModule(模块)`。
