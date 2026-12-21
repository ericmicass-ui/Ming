# SpeakMate 项目状态

> 最后更新：2026-12-21（第九阶段：安全审计问题 F1–F5 修复，详见 `AUDIT_FIX_REPORT.md`；2026-12-19 第六批续：移除全部语音功能；第六批：PyWebView 桌面窗口 `desktop.py` + 路径集中 `paths.py`；第五批：数据迁到 SQLite——服务端 `db.py` + 前端“内存缓存、后台落库”的存储后端，首次启动自动导入 localStorage 旧数据；第四批：前端迁移收尾——历史/收藏/复习迁成 Vue 视图 + 响应式数据 store，退役 Flask 回退页；第三批：数据层抽离为 `storage.js` 并接入；第二批：测试环境加固 + git 基线 + 真实浏览器 e2e；第一批：全面审计与基础优化）
> 本文件每轮开发后更新。历史修复说明已归档到 `docs/历史修复记录/`。

## 1. 一句话现状

Vue 3 + Vite 前端 + Flask 后端 + DeepSeek 的本地英语口语陪练。核心流程（开始练习 → 对话 → 提示 → 结束复盘 → 历史恢复 → 知识助手）可用，数据在本机 SQLite（`data/speakmate.db`，首次启动自动从浏览器 `localStorage` 导入）。本轮未发现 P0；修复了 4 个 P1、6 个 P2 问题。前端是"Vue 外壳 + 缩小后的旧版控制器"；迁移已按方案 B 收尾（见 4d），不再单独安排迁移批次。

## 2. 架构速览

| 层 | 位置 | 说明 |
|---|---|---|
| 后端 | `app.py`、`prompts.py`、`db.py` | Flask：`GET /`、`/api/health`、`POST /api/chat`（start/reply/hint/summary）、`POST /api/tutor`、**`GET /api/storage`、`POST /api/storage/batch`（SQLite 键值存储，见 4e）**。限流（内存）、JSON 错误处理、请求体上限 320 KB、上游超时 (10s 连接, 60s 读取)，含重试最长约 140 s |
| Vue 外壳 | `frontend/src/` | `App.vue`（挂载 + 注册桥 + 加载旧控制器）、`AppSidebar.vue`、`PracticeHome.vue`、`ChatWindow.vue`；**`stores/library.js`（响应式数据 store）、`components/modal/`（`HistoryView` / `LibraryView` / `ReviewView`）、`modalViews.js`（把视图挂进弹窗外壳）**；`stores/chat.js` / `stores/practice.js` |
| 旧版控制器 | `static/js/app.js`（**唯一源文件**，约 600 行）、`utils.js`、`storage.js` | 练习会话与 AI 请求、学习统计 / 设置 / 错题 / 复盘 / 说明弹窗，以及弹窗外壳（标题、焦点陷阱、Esc、所有权令牌）。`npm run dev/build` 自动同步到 `frontend/public/legacy/` |
| 桥接 | `window.SpeakMateChat / SpeakMatePractice / SpeakMateLegacy / SpeakMateStart / SpeakMateLibrary / SpeakMateViews` | Vue ↔ 旧控制器的双向接口；`stats` 在两边是同一个响应式对象 |
| 数据 | **SQLite `data/speakmate.db`**（`db.py`；`SPEAKMATE_DB` 可改位置），前端**统一经 `static/js/storage.js`（`window.SpeakMateStorage`）读写**，`app.js` 不再直接碰存储；服务不可用时退回浏览器 `localStorage` | `speakmate_v2`（统计/收藏/错题）、`speakmate_sessions`（练习历史，最多 100 条）、`speakmate_theme`、`speakmate_sessions_unreadable`（损坏数据留底） |
| 密钥 | 根目录 `.env`（已 gitignore） | `/api/health` 只返回 `configured` 布尔值，不返回 Key；上游错误原文不透传给前端（有测试） |

启动：Windows 双击 `start_windows.bat`；Linux/macOS 运行 `./start.sh`。每次启动重新构建前端。

## 3. 本轮审计与修复

分级：P0 = 无法运行/核心功能不可用；P1 = 功能错误或数据风险；P2 = 稳健性；P3 = 清理。

**P0：未发现。** 基线（修改前）：依赖安装、构建、Flask 21 项、Node 21 项、原 e2e 全部通过，`npm audit` 0 漏洞。

### P1
| # | 问题 | 复现方式 | 修复 |
|---|---|---|---|
| P1-1 | **AI 慢响应回来时覆盖用户已打开的弹窗**：结束练习后关掉"正在生成复盘"并打开"练习历史"，复盘到达时把历史列表整个替换成复盘；"给我一点提示"同理 | 新增 e2e B3/B4/B6，修复前失败 | 弹窗"所有权令牌"（`beginModal`/`modalIsCurrent`）：异步结果只在其弹窗仍在屏幕上时渲染；否则只保存数据并 toast"复盘已生成，可在练习历史中查看"。提示回来时若已有其他弹窗则不覆盖 |
| P1-2 | **弹窗死胡同**：历史→"查看复盘"、收藏→"今日待复习"、设置→"错题记忆"都只能关掉再重开，且复习空状态无出口 | e2e A3/A9，修复前失败 | 增加"← 返回练习历史 / 返回我的收藏 / 返回设置"。同时避免了 `onclick=renderDuePhrases` 把点击事件当参数传入的同类隐患（见 `onBack` 校验） |
| P1-3 | **离开练习页后无法回到进行中的对话**：侧栏点"练习大厅"后，除"练习历史→继续练习"（会结束当前练习）外没有入口，而页面文案写着"返回大厅不会结束练习" | e2e B1/B2，修复前失败 | 大厅新增"▶ 返回进行中的练习 / 查看刚结束的练习"按钮 |
| P1-4 | **练习记录超过 30 条会被静默删除最旧记录**；导入备份、导入记录同样被截断到 30 条 | e2e C1，修复前实际保留 30 | 上限提高到 100（`SESSION_LIMIT`），超出时明确提示"请先导出备份"；备份导入/记录导入使用同一上限 |

### P2
| # | 问题 | 修复 |
|---|---|---|
| P2-1 | `level`/`mode` 传列表/对象时 `x in dict` 抛 `TypeError`，返回 500 并在日志打印 traceback | `is_choice()` 校验，返回 400；`/api/chat`、`/api/tutor` 均已覆盖，有测试 |
| P2-2 | 浏览器里 `speakmate_sessions` 损坏时，下一次保存会直接覆盖，原始数据无声丢失 | 覆盖前先另存 `speakmate_sessions_unreadable`（e2e D1） |
| P2-3 | 知识助手请求没有超时，网络异常时按钮可能一直停在"思考中…" | 90 秒 `AbortController` + 明确提示 |
| P2-4 | AI 忙碌时点"开始练习"毫无反应 | 提示"AI 正在处理上一个请求，请稍候…"（e2e B8） |
| P2-5 | Vue 模式下旧控制器仍为每条消息构建一份**不可见**的 DOM（重复渲染） | Vue 模式下跳过；回退页不受影响（冒烟 6/6） |
| P2-6 | 开发热更新重挂载 `App.vue` 会再次加载旧控制器，所有监听器注册两次 | 已加载则跳过 |

### P3
- 移除无人引用的 `frontend/src/api/`、`chatState.topic/feedback/phrases`、`SpeakMateChat.addPhrase`、隐藏的 `legacyComposerPlaceholder`。
- 根目录 4 个历史说明文件和 README 的旧阶段日志归档到 `docs/历史修复记录/`；README 中已过期的描述（如"125 秒超时""Vite 构建未验证"）已更新。
- 测试基础设施：mock DeepSeek 改为多线程并支持延迟（`MOCK_DELAY_SUMMARY/HINT`）；新增共享 `tests/e2e/harness.js`；删除了我自己先写入的一个占位"假通过"用例并换成真实用例。

### 关于"练习历史 ↔ 复习页面切换卡住"
- 我**没有**在 jsdom 里复现出字面意义的"整页无响应"：修复前，连续快速切换五个入口并关闭弹窗（A13/A14）本来就是正常的，弹窗层级（z-index 20 > 侧栏 5）也排除了"弹窗开着还能点到侧栏"的路径。
- 实际找到并修复的是会造成"卡住"体感的真实缺陷：P1-1（弹窗内容被延迟结果覆盖，标题/高亮与内容不一致）、P1-2（死胡同）、P1-3（找不到进行中的练习）。
- **仍需你在真实浏览器里确认**。如果还会卡，请告诉我具体点击顺序和控制台（F12）截图，jsdom 无法覆盖焦点陷阱、CSS 遮罩、浏览器扩展等因素。

## 4. 修改文件清单

修改：`app.py`、`static/js/app.js`（= `frontend/public/legacy/app.js`，构建时自动同步）、`static/css/style.css`、`frontend/package.json`（test 脚本）、`frontend/src/App.vue`、`frontend/src/stores/chat.js`、`frontend/src/components/MainWorkspace.vue`、`frontend/src/components/practice/PracticeHome.vue`、`tests/test_app.py`、`tests/e2e/mock_deepseek.py`、`README.md`

新增：`PROJECT_STATUS.md`、`tests/e2e_modals.js`、`tests/e2e/harness.js`、`docs/历史修复记录/`（归档 5 个文件）

删除：`frontend/src/api/request.js`、`frontend/src/api/practice.js`（无引用）

未改动：`prompts.py`、`requirements.txt`、`.env.example`、`start.sh`、`start_windows.bat`、`templates/index.html`、`frontend/src` 中其余组件。**未触碰任何用户数据**（没有用户数据在项目目录里，数据在浏览器 localStorage）。修改前的备份：你上传的原压缩包 `SpeakMate_Vue3_全面修复版_20261217_v2.zip` 即为完整备份（我在修改前另做了一份沙箱内副本，用 `diff` 生成了上面的清单）。**请保留原 zip，直到你确认新版本可用。**

## 4b. 第二批工作记录（测试加固 + git + 浏览器 e2e）

1. **e2e 测试环境加固**（`tests/e2e/harness.js`）：
   - Node 24 下 jsdom 的跨 realm `AbortSignal` 被 undici `fetch` 拒绝 → harness 的 `windowFetch()` 把外部 signal 转成本 realm 的 `AbortSignal`；
   - Windows 上 `python3` 解析到 Microsoft Store 空壳导致 Flask 起不来 → `resolvePython()` 优先用项目 `.venv` 的 Python；
   - 抽出 `spawnServers()`（mock DeepSeek + Flask 双进程 + `/api/health` 轮询），`tests/e2e_vue.js` 改为走共享 harness。
2. **git 基线**：`git init` + `.gitignore`（`.env`、`.venv/`、`__pycache__/`、`static/vue/`、`.e2e-bundle/`、`node_modules/`），基线提交 `2114207`（47 个文件，已验证 `.env` 等不进库）。
3. **真实浏览器 e2e**（新增 `tests/e2e_browser.js`，Playwright）：18 项检查（B-1..B-18），覆盖主流程（开始→对话→教练卡→复制→提示弹窗 Esc/焦点→结束复盘）、种子数据下的历史/收藏、大厅"返回进行中的练习"。本机 Playwright 官方 Chromium 装不上，改走系统 Edge（`chromium.launch({ channel: 'msedge' })`），可用 `BROWSER_CHANNEL` / `BROWSER_EXECUTABLE` 环境变量覆盖。运行：`cd frontend && npm run test:browser`。
4. **发现但未修（超出本轮范围）**：应用没有 favicon，真实浏览器请求 `/favicon.ico` 404，浏览器测试里已路由掉；（第三批更正）`static/vue/legacy/` 不是死目录：它是 Vite 构建时从 `frontend/public/legacy/` 复制出来的产物（已 gitignore，每次构建重新生成），无需手动删除。

## 4c. 第三批工作记录（数据层抽离，状态：已接入、测试全绿）

目标：把对 `localStorage` 的全部读写收口到一个模块，为后续迁移到 Vue store 做准备。行为保持不变。

1. **新增 `static/js/storage.js`**（`window.SpeakMateStorage`，同时支持 Node `require`）：统计读写与规范化、历史读写（损坏数据先另存 `speakmate_sessions_unreadable`）、100 条上限、导入清洗/合并、主题、以及备份导入回滚用的 `raw/rawSet/remove`。
2. **`app.js` 接入**：删除自带的 `STORAGE`、`loadStats`、`safeGet/safeSet`、`readSessionsForWrite`；持久化、导出、完整备份导入（含回滚）、历史导入、删除记录、主题全部改走 `SpeakMateStorage`。`app.js` 里已没有 `localStorage` 字样（有测试守护）。
3. **加载顺序** `utils.js → storage.js → app.js`：`App.vue`（Vue 外壳）和 `templates/index.html`（Flask 回退页）都已更新，并有测试断言顺序。`sync-legacy.mjs` 同步三个文件。
4. **新增测试**：`tests/test_storage_store.js`（13 项，已进 `npm test`）、`tests/e2e_storage.js`（25 项，已进 `npm run test:e2e`）；`test_data_safety.js` 的断言改为匹配新代码，并新增 3 项守护（无直接 localStorage、加载顺序、public 副本同步）。
5. **变异验证**：临时删掉备份导入的回滚代码，`e2e_storage` 的 S2.2 立即失败，还原后通过——说明该用例真能抓到回退。
6. **杂项**：新增 `.gitattributes`（`*.bat` 固定 CRLF、`*.sh` 固定 LF），解决 `start_windows.bat` 因行尾变化整文件显示为已修改的问题。

**行为上的细微变化**（均为更严格/更一致，无数据丢失风险）：
- 历史导入现在与完整备份导入使用同一套清洗规则，会丢弃内容为空白的消息（此前只要求是字符串）。
- 主题只接受 `dark` / `light`（此前任何非空值都会被当作主题名写到页面上）。
- 旧版收藏短语（字符串）规范化时多了 `step:0` 字段。

## 4d. 第四批工作记录（前端迁移收尾：方案 B「迁到够用就停」）

1. **响应式数据 store**（`frontend/src/stores/library.js`）：`stats` 是深度响应式，且与 `SpeakMateStorage` 里的活对象是**同一个对象**——旧控制器仍在原地修改它，Vue 视图自动更新，无需镜像和同步代码；`sessions` 是历史快照，`refreshSessions()` 整体替换。动作（导入/删除历史、复习评分、删除收藏）都在这里，存储读写仍只经 `storage.js`。
2. **三个弹窗迁成 Vue 组件**：`HistoryView`（练习历史）、`LibraryView`（我的收藏）、`ReviewView`（今日短语复习），经 `modalViews.js` 的 `mountView()` 挂进旧弹窗外壳的 `#modalBody`。外壳（标题、焦点陷阱、Esc、"慢响应不覆盖弹窗"的令牌、导航高亮）原样保留并继续由旧控制器管理；DOM 类名和文案保持不变，因此样式和 Playwright 选择器不受影响。
3. **旧控制器瘦身**：删除 `openHistory` / `openLibrary` / `renderDuePhrases` 的命令式实现，以及历史导入、删除记录等逻辑；`app.js` 58.8 KB → 48.4 KB，727 → 602 行。备份导入后改为 `lib.reloadStats()` + `lib.refreshSessions()`，保存会话后刷新历史快照。
4. **退役 Flask 回退页**：删除 `templates/index.html` 和 `tests/ui_smoke.js`；未构建前端时 `/` 返回 503 + 构建指引（有测试）。原因：回退页要求旧控制器继续自己渲染历史/收藏/复习，与迁移互斥；`start_windows.bat` / `start.sh` 每次启动都会构建，正常启动路径不受影响。**如果你需要无构建环境下的回退页，从 git 历史（`4c16cd5`）恢复即可。**
5. **行为改进（顺带）**：后台复盘生成完成时，已打开的历史列表会自动出现该条的"查看复盘"（B6b，经变异验证）；复习页点"显示英文答案"后焦点移到"记住了"；历史导入后会重置文件输入，同一文件可再次导入。
6. **测试**：新增 `tests/test_library_store.mjs`（10 项，含"就地修改驱动 Vue 响应"的关键机制）；`e2e_modals` 的 A8 改为等待 Vue 更新（断言不变）并新增 B6b；`test_data_safety` 增加"旧控制器不再保留这三块"、"桥接先于脚本加载"的守卫；`test_vue_navigation` 改为断言旧控制器不再绑定开始按钮、不再依赖回退页。
7. **有意保留在旧控制器、不再迁移的部分**：练习会话状态与 API 调用、学习统计弹窗、设置与备份弹窗、错题记忆、复盘渲染、使用说明。它们不在用户反复遇到问题的路径上，迁移没有可见收益；以后改到哪块再顺手迁。

## 4e. 第五批工作记录（SQLite 迁移）

目标：学习数据不再受浏览器 5 MB 配额和“清站点数据”影响，且**不改旧控制器 / Vue store 依赖的同步读写接口**。

1. **后端**（`db.py` + `app.py`）：一张键值表 `kv(key, value, updated_at)`，WAL 模式；键白名单（4 个数据键 + 迁移标记），拒绝其他键；`GET /api/storage` 一次取全部，`POST /api/storage/batch` 一个事务写入多键（要么全部成功要么全部不变）。存储接口的请求体上限单独放宽（约 60 MB，单值 30 MB），AI 接口仍是 320 KB。数据库文件默认 `data/speakmate.db`（已 gitignore，不可经 HTTP 访问），目录自动创建。
2. **前端存储后端**（`storage.js`）：`load()` 在旧控制器启动前执行——整库载入内存，之后读是同步的、写先改内存再后台批量落库（同一时刻的多次写合并为一次请求，同键以最新值为准）。`App.vue` 在加载 `app.js` 之前 `await load()`。
3. **一次性迁移**：数据库没有 `speakmate_migrated` 标记时，把 `localStorage` 的 4 个键复制进数据库（**不覆盖数据库已有的键**），写入标记；`localStorage` 原数据**保留不删**，作备份。上传失败则整体退回 `localStorage` 模式，不会半导入。
4. **失败处理**：单值超过 20 MB 时同步拒绝（保持原来“写入返回 false → 备份导入回滚”的约定）；落库失败时数据留在内存、只提示一次、2 秒后自动重试、成功后提示恢复；存在未落库的写入时关闭页面会触发浏览器的离开确认。连不上服务时提示并退回 `localStorage`。
5. **测试**：`tests/test_storage_api.py`（12 项：往返、重启后仍在、非法键/形状、原子性、超限、并发写、AI 接口体积限制不变）；`test_storage_store.js` 新增 15 项（迁移一次性/不覆盖/失败回退、合并写、重试不丢不乱序、100 条上限、损坏数据留底）；`e2e_storage` 的回滚用例改为“写入被拒绝”，并新增 S3（首次迁移进数据库、UI 改动到达数据库、全新浏览器环境读到同一份数据、落库失败→提示→恢复）；e2e 的 harness 每次起独立临时数据库；`e2e_browser` 每个上下文前清库以便重新迁移。**变异验证**：去掉失败重试 → S3.16–18 与单元测试失败；让迁移覆盖已有行 → 单元测试失败；还原后全绿。
6. **行为上的变化 / 取舍**：写入由同步变为“内存立即生效、数据库毫秒级后到”；多个标签页同时开着仍是“最后写入覆盖”（与 localStorage 时代相同，未新增风险）；SQLite 没有 5 MB 配额，但单值上限 20 MB。

## 4f. 第六批工作记录（PyWebView 桌面窗口）

前提：你已在本机验证第五批 SQLite 迁移通过。行为保持不变，只新增启动方式。

1. **`paths.py`**：集中 `resource_dir()`（静态资源）/ `app_home()`（`.env`、`data/`）。源码运行时与此前完全一致（仍在项目目录，你现有的 `data/speakmate.db` 照常使用）；`sys.frozen`（PyInstaller）时资源取自包内、`.env` 与数据库放 `%APPDATA%\SpeakMate`（`SPEAKMATE_HOME` 可覆盖，`SPEAKMATE_DB` 仍优先）。`app.py` 只改了 3 行取路径的地方。
2. **`desktop.py`**：进程内用 werkzeug 起 Flask（仅 127.0.0.1，可干净关闭）→ `/api/health` 就绪后开 PyWebView 窗口；端口被占用自动换；已有 SpeakMate 在跑则复用且关窗不关它；未装 PyWebView 或加 `--browser` 退回系统浏览器；开启 `ALLOW_DOWNLOADS`（备份/CSV 导出用 `<a download>`）；**关闭窗口前最多等 5 秒让后台落库完成**（原生窗口没有 beforeunload 提示）；打包态首次运行自动生成 `.env` 模板。
3. **新增** `requirements-desktop.txt`（pywebview，单独文件，不影响 e2e/CI）、`start_desktop.bat`（CRLF）。
4. **测试**：新增 `tests/test_desktop.py` 18 项（路径源码/打包两种状态、端口选择、非 SpeakMate 监听者不被误认、服务启动/停止/释放端口、复用已有服务不误关、落库等待/超时/探测失败不卡关闭、窗口设置与 closing 钩子、`.env` 模板只建一次不覆盖）。**变异验证**：让 `main` 关掉不属于自己的服务、让关窗不再等待落库，对应用例均失败；还原后全绿。后端总计 **59/59**。

**未验证（沙箱没有 Windows / WebView2 / 桌面环境，如实说明）**：真实 PyWebView 窗口能否弹出；“导出备份”下载是否弹出保存对话框；剪贴板复制；关窗落库的真实时序；`start_desktop.bat`。

## 4g. 第六批续：移除全部语音功能

原因（你的决定）：朗读音色不好听；桌面窗口里语音输入识别不到麦克风。统计后共四类，全部删除：

| 功能 | 删除内容 |
|---|---|
| 英语朗读 | 对话气泡「🔊 朗读」、收藏弹窗「朗读」、复习弹窗「🔊 朗读」、`speakText` |
| 自动朗读 + 语速 | 输入区的「自动朗读」复选框、语速下拉、两处 `autoRead` 触发 |
| 语音输入 | 「🎙 语音输入」按钮、识别语言下拉、`setupVoice` / `startVoice` / `recognition` |
| 跟读识别 | 「🎙 跟读识别」按钮、匹配度/逐词对比结果、`runReadAloud` / `checkReadAloud`，以及只为它服务的 `utils.js` 的 `alignWords` / `tokenize` |

另清理：`chat.js` 的 `autoRead` / `speechRate` / `voiceLanguage` 状态、`MainWorkspace.vue` 里 4 个隐藏的兼容节点、`ChatWindow.vue` 的 `syncLegacy`、桥接对象 `SpeakMateLegacy` 的 `runReadAloud` / `speakText`、3 段 CSS、使用说明第 5 条的文案。

**数据不受影响**：这些功能从未往统计/历史/收藏/备份里写过字段，旧数据与旧备份照常可用。保留的是气泡里的「复制英文」和「显示中文」。

**测试**：先写守卫测试 `tests/test_no_voice.js`（扫描前端源码、旧控制器、CSS、后端是否含 `speechSynthesis` / `SpeechRecognition` / `朗读` / `语音` / `跟读` / 🎙 / 🔊 等，并断言 `utils` 不再导出 `alignWords`），**删除前确认它失败**（291 处命中），删除后通过；已进 `npm test`。删掉 3 个只测语音的旧用例（`alignWords`、`tokenize`、语速下拉）；`e2e_vue` 新增“对话窗口无任何语音控件”，`e2e_browser` 的 B-6 由“speechSynthesis 存在”改为同样的检查（**真实浏览器套件沙箱无法运行，请本机执行 `npm run test:browser`**）。

**顺带修复一个原有的偶发崩溃**：启动时的 `/api/health` 回调在页面/窗口已销毁后仍去改 DOM 并抛出未捕获异常，会让 `e2e_storage` 随机崩溃（基线 6 次里出现 1 次；本批改动后 5 次里出现 3 次）。现在页面不在时静默跳过；修复后连续 12 次零失败。真实使用中影响很小，但它会让测试时好时坏。

**结果**：Node 单元 **63/63**；e2e 三套共 **98 项通过、0 失败**；Flask **59/59**。

**对桌面化的影响**：此前列为“最大功能风险”的 WebView2 麦克风 / Web Speech 问题不再存在；桌面窗口的待验证项只剩弹窗、下载导出、剪贴板、关窗落库（见 4f）。

## 5. 测试报告（第五批结束时在沙箱实际运行）

| 项目 | 结果 |
|---|---|
| 依赖 | `npm ci` 成功；`npm audit` 0 漏洞；`pip install -r requirements.txt` 成功 |
| 前端构建 | `npm run build` 通过（20 个模块，约 2 秒）；Vite 开发服务器页面/`main.js`/旧控制器均 200 |
| Flask 单元（`python -m unittest discover -s tests`，需先构建前端） | **41/41**（含 SQLite 存储接口 12 项）；此前 **29/29**（原 21；新增类型校验 1 + 上游故障 6：缺 Key、401/402/429/5xx/404、超时/断连、截断重试、错误原文不泄露、health 不泄露 Key）；第四批新增：未构建前端时 `/` 返回 503 + 构建提示 |
| Node 单元/静态（`npm test`） | **49/49**（含 storage 13 项、library store 10 项、数据安全守护） |
| 回退页冒烟 | 已随回退页退役（第四批） |
| e2e 存储层（第三批新增，第五批扩充） | 全部通过（含 S3 数据库迁移/持久化/失败恢复 18 项）；此前 **25/25**：主题持久化、历史导入（去重/排序）、删除、非法文件不改数据、完整备份导入（清洗/刷新/应用主题）、写入配额失败后统计与历史回滚 |
| e2e 主流程 | **22/22**（开始→对话→提示→结束复盘→历史恢复→知识助手） |
| e2e 页面切换/竞态/数据（新增） | **31/31**（第四批新增 B6b：后台复盘完成后已打开的历史列表自动出现“查看复盘”；A8 改为等待 Vue 视图更新）：A 历史/复盘/收藏/复习切换与快速切换、B 慢 AI 竞态与"返回练习"入口、C 100 条上限、D 损坏数据留底；含控制台报错捕获（0 条） |
| 真实启动 | `python app.py`：首页/静态资源/旧控制器 200；`.env`、`app.py` 不可经 HTTP 访问（404）；start/reply/hint/summary/tutor 走 mock 全部 200；坏 JSON 400、404/405/413/429 均为 JSON；日志 0 个 traceback |
| `start.sh` | 在干净副本中从零执行成功（装依赖→构建→venv→pip→启动），`.env` 的 `PORT` 生效 |
| 修复前对照 | 新增的 e2e 在未修复代码上 **9 项失败**（A3、A9、B1–B6、C1），修复后全部通过 |
| 真实浏览器 e2e（第二批新增） | **18/18**（`tests/e2e_browser.js`，Playwright + 本机 Edge）：真实 CSS 可见性、剪贴板、无语音控件检查（B-6）、Esc 关闭弹窗、对话框内焦点、控制台报错捕获（favicon 404 已在测试内路由掉）；**第三、四批改动后未重跑**（沙箱没有 Edge/Chromium），请在本机执行 `cd frontend && npm run test:browser` 确认 |

### 无法执行 / 未验证（如实说明）
- **真实 DeepSeek**：没有 Key，全部 AI 响应来自 mock。真实模型的输出质量、真实超时/限流表现未测。
- **真实浏览器**：第二批已用 Playwright + Edge 覆盖主流程/历史/收藏/大厅（18 项）与样式、剪贴板、焦点、控制台；仍未验证的有：浏览器扩展干扰、`start_windows.bat` 双启动路径、长会话（300 条）下的渲染性能。
- **`start_windows.bat`**：在 Linux 沙箱无法运行，仅做了代码审阅。
- **设置页的导出/导入 JSON、CSV 导出**：jsdom 缺少 `Blob`/`File` 等完整实现，未做端到端；只有静态测试（`test_data_safety.js`）和"弹窗能打开、不报错"。
- 学习统计页：只验证能打开且不报错，未逐项核对数字。

## 6. 尚未解决的问题

1. **架构债（已收口，决定不再单独迁移）**：旧控制器剩余约 600 行，仍持有练习会话状态（闭包变量）、统计/设置/错题/复盘/说明弹窗，并与 Vue 的 chat store 之间保留一份镜像（靠 `window.*` 桥同步）。数据层与历史/收藏/复习已经是 Vue 的单一来源（见 4d）。以后改到哪块再顺手迁。
2. **存储（第五批已解决配额问题）**：数据在 SQLite，不再受 5 MB 配额限制。遗留：多标签页同时修改仍是“最后写入覆盖”；`localStorage` 里的旧数据迁移后保留未删，确认稳定后可加一个“清理旧浏览器数据”入口；数据库文件的备份靠复制文件或设置页导出。
3. **复盘提示的位置**：后台生成完成时只有 toast 提示，没有"未读复盘"标记。
4. **`npm test` 不自动同步旧脚本**：修改 `static/js/*.js` 后必须先 `npm run build`/`dev`，否则 `public/legacy` 一致性断言会失败。这是有意的防漂移守卫，但容易让新接手的人困惑。
5. **Flask 开发服务器 + 内存限流**：仅本机使用没问题；启动时的"development server"警告是预期的。多进程/对外部署不适用。
6. **真实浏览器 e2e 已就位**（第二批）：`tests/e2e_browser.js`（18 项，Edge 通道）已进回归；仍未覆盖的是长会话渲染性能、浏览器扩展场景。
7. 未做性能测试（超长对话 300 条、历史 100 条时的渲染耗时）。

## 7. 下一批建议（按优先级）

1. **你先手动验证 SQLite 迁移**（10 分钟）：在**原来用过的浏览器**里启动新版 → 应看到“已把浏览器中的旧数据导入数据库”提示，历史/收藏/统计数量与之前一致 → 练一轮、收藏一句、切换主题 → **完全退出程序再启动**，数据都在 → 换另一个浏览器（或无痕窗口）打开同一地址，应看到同一份数据 → 项目目录下出现 `data/speakmate.db`。并在本机运行 `cd frontend && npm run test:browser`（沙箱没有 Edge/Chromium，真实浏览器套件第三至五批后均未重跑）。有问题请给我操作步骤和控制台截图。
2. ~~PyWebView 桌面窗口~~（第六批已完成代码与单元测试，**待你在 Windows 上手动验证**，见 4f 的“未验证”清单）→ 3. **PyInstaller 打包 EXE**（路径已由 `paths.py` 处理；下一批需写 spec 文件，把 `static/vue/` 作为数据带入，windowed 模式；并处理打包态首次运行缺 API Key 的提示）。
4. 小项（随时可插）：未读复盘标记、favicon、“清理旧浏览器数据”入口、`npm test` 不自动同步旧脚本的提示更醒目。

> 原则不变：每一步先加测试再改代码，不一次性重写。

## 8. 第八批：整体体验与知识助手交互重整（2026-12-19）

### 体验与视觉
- 新增独立 `static/css/design-refresh.css` 作为统一视觉覆盖层，并由 Vue 入口显式加载；不改动业务数据结构、SQLite 存储、会话接口与复盘接口。
- 统一颜色、边框、阴影、圆角、字体层级与控件尺寸；整体采用低饱和蓝灰色、白色内容面板和轻量强调色，减少此前多轮样式叠加产生的视觉噪音。
- 左侧导航、首页标题、学习概览、练习主题、设置区、辅助卡片统一间距和层级；主题卡片收敛到三列，避免宽屏上过度铺开。
- 练习工作台采用主对话优先的双栏布局；主对话拥有更大宽度，知识助手保持独立侧栏；操作层级明确：返回/状态/复制/结束练习分组，发送回答是主要操作。
- 增加 900px、620px 两档响应式规则，窄屏下侧栏收窄、工作台改为纵向排列、表单与按钮允许自然换行。
- 修正设置页、帮助页和首页对数据保存位置的旧描述：学习记录、统计、收藏实际保存在本机 SQLite 数据库，而不是仅保存在浏览器 localStorage。

### 知识助手交互
- 移除固定的三个示例问题，改为两个与当前对话关联的动作：「解释对方刚才的话」「优化我的上一句」。
- 动作从当前会话 `history` 反向查找最近一条对应角色的真实发言，并把原句一并附加到提问中；没有对应发言时按钮禁用。新开练习、恢复历史和每轮回复后重新刷新可用状态。
- 保留自由提问与独立 `tutorHistory`；助手对话不改变主练习轮数，也不接管角色扮演。
- 后端提示词明确要求把 `tutor_history` 当作连续对话，依据紧邻的问答理解追问，最新问题优先；指代不清时先澄清，禁止重复旧答案或接管角色扮演。
- 助手请求期间锁定快捷操作，避免用户连续点击造成并发问答；结束后按最新对话重新计算按钮状态。
- 增加 `tests/test_tutor_context.mjs`，覆盖固定问题移除、上下文快捷动作、连续追问上下文和角色隔离。

### 本轮验证
- `node --check static/js/app.js`：通过。
- `python -m py_compile app.py`：通过。
- `git diff --check`：通过。
- Node 测试：56 项中 55 项通过；唯一未通过项是 `test_library_store.mjs` 无法导入本执行环境不完整的 `frontend/node_modules/vue/index.mjs`，并非断言失败。其余 55 项（含新增知识助手测试）通过。
- `npm ci` 连续尝试后均超时，依赖未能完整安装，因此 Vite 构建与浏览器 e2e 未能执行；不将其记为通过。
- Flask 测试因当前执行环境没有安装 Flask 而未能运行；Python 文件语法检查通过。
- `frontend/public/legacy/app.js` 已由 `frontend/scripts/sync-legacy.mjs` 从 `static/js/app.js` 同步。


## 10. 英语知识助手异常修复（2026-12-19）

### 用户反馈
- 知识助手提问后显示“AI 返回格式暂时无法识别”。
- 相同问题在聊天记录中出现两次，失败请求没有明确的消息状态。

### 修复
- `call_deepseek` 对助手响应增加兼容解析：支持标准 JSON、Markdown fenced JSON、混有说明文字的 JSON；当兼容网关忽略 JSON mode 时，知识助手将非空纯文本作为答案展示，不再因格式包装差异直接失败。
- 知识助手 token 上限提高到 1600；其他练习接口保持原有严格 JSON 校验。
- 明确处理截断响应，避免把内部 `truncated` 当作通用 JSON 解析错误。
- 前端保留提交锁；同一问题请求失败后再次发送时复用原来的用户消息气泡，避免聊天记录重复；失败消息增加弱化/虚线状态，并提示可以直接再次发送。
- 同步 `static/js/app.js` 到 `frontend/public/legacy/app.js`。

### 验证
- `node --check static/js/app.js`：通过。
- `node --test tests/test_tutor_context.mjs`：3/3 通过。
- `python -m py_compile app.py`：通过。
- Flask 单元测试未能执行：当前执行环境没有安装 Flask（`ModuleNotFoundError`），需在用户本机项目虚拟环境验证。


## 11. 第九阶段：安全审计问题修复与质量验收（2026-12-21）

完整说明见 `AUDIT_FIX_REPORT.md`。要点：
- **F1**：`TRUSTED_HOSTS = ["127.0.0.1", "localhost"]`；`/api/` 的非本地 `Origin` 返回 403（无 Origin 的请求不受影响）。
- **F2**：interview 模式文案统一为“面试练习”（界面 + README），有静态测试。
- **F3**：前端按 UTF-8 字节计数，单值 30 MiB 与 `db.py` 一致；永久错误（4xx，除 408/425/429）停止重试并保留数据，临时错误继续自动重试；`whenSaved()` 如实返回 false；桌面端关闭时未保存数据会弹确认框；批量请求体上限按 5 键 × 2 倍转义重新推导（约 300 MiB）；无法编码的值返回 400 而非 500。
- **F4**：`requests` 升至 2.33.0。
- **F5**：提示文案按 SQLite/浏览器模式区分；内联 favicon；测试文件句柄统一 `with open`；legacy 副本同步有测试。
- **测试（沙箱实测）**：后端 99/99、前端 102/102、jsdom E2E 98 项全过、`npm audit` 0、`pip check` 干净。**真实浏览器 E2E、真实 PyWebView、Windows 流程：未验证。**
- **遗留**：Flask 3.1.0 / python-dotenv 1.0.1 有较新公告但不可达，建议打包前单独升级并全量回归；无“重试保存”按钮。
- **下一阶段**：Windows EXE 打包（先完成报告 §6 的三项验证）。
