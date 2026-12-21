# SpeakMate 第九阶段：审计问题修复报告（F1–F5）

日期：2026-12-21　环境：Linux 沙箱（Python 3.12、Node 22、Flask 3.1.0）。Windows 与真实浏览器相关项见“未验证”。

## 1. 修改内容

### F1 本地服务 Host 校验
- `app.py`：`app.config["TRUSTED_HOSTS"] = ["127.0.0.1", "localhost"]`（端口不限，`PORT` 设置与桌面端空闲端口回退不受影响）。`Host: evil.example:5000`、`127.0.0.1.evil.example`、`[::1]`、`0.0.0.0` 等一律 400。
- Origin 评估结论：**增加**。`/api/` 请求若带 `Origin` 且主机名不是本地主机 → 403。没有 `Origin` 头的请求（PyWebView 导航、`desktop.py` 的 urllib 健康探测、curl、同源 GET）完全不受影响；故意不比较 Origin 端口，以兼容 Vite 开发端口 5173 与桌面端备用端口。页面与静态资源不做 Origin 检查。
- 说明：旧代码里 `get_json()` 本就要求 JSON Content-Type，跨站“简单请求”原本就进不去；Origin 检查是纵深防御。

### F2 面试模式文案
- `PracticeConfig.vue`：interview 选项“角色扮演”→“面试练习”；`README.md` 同步。
- 已核对其他位置：复盘页本就叫“面试表现”，后端提示词是澳洲雇主/招聘人员面试，二者一致。未改动 interview 的 AI 行为。
- 静态测试 `tests/test_mode_labels.js` 防回退（含“标签与后端行为一致”的检查）。

### F3 前后端存储限制
- `static/js/storage.js`（`frontend/public/legacy/storage.js` 为同步副本）：
  - 上限改为 `limits.maxValueBytes = 30 MiB`，按 UTF-8 字节计，TextEncoder 优先，无 TextEncoder 时回退到等价的手写计数；单值上限与 `db.py` 的 `MAX_VALUE_BYTES` 一致（测试直接解析 `db.py` 比对）。
  - 永久错误（4xx，除 408/425/429）：只尝试一次，不进入 2 秒重试；数据保留在内存、不丢弃；`onError` 带 `permanent/status/keys`；该键进入 `failed` 状态。
  - 临时错误（断网、超时、5xx、408/425/429）：保持原有自动重试与恢复提示。
  - 批量写入是原子的，一个键被拒会连累其他键，所以永久拒绝多键批次时改为逐键重发，只有真正被拒的键保持失败。
  - `whenSaved()`：有数据被永久拒绝时 resolve `false`，不再误导；等待中的调用方也会被释放。
  - 新接口：`saveState()`、`retryFailedWrites()`、`utf8ByteLength()`、`isPermanentStatus()`、`saveFailureHint()`。用户对该键再次写入也会自动重新尝试。
- `db.py`：新增 `STORAGE_BATCH_MAX_BODY_BYTES`。推导：5 个白名单键 × (30 MiB × 2〔值本身是 JSON 字符串，外层转义最多翻倍〕+ 1 KiB) + 64 KiB ≈ 300 MiB。旧上限 60 MiB 连两个满额合法值都会 413（已复现并有回归测试）。单值 30 MiB 检查仍在 `apply()` 中，不受请求体上限影响。
- `db.py`：含孤立代理字符等无法 UTF-8 编码的值，原来抛 `UnicodeEncodeError` → 500（前端会当临时错误无限重试），现在返回明确的 400。
- `app.py`：`/api/storage/batch` 使用新的请求体上限。
- `desktop.py`：关闭窗口时先等待落库（最多 5 秒）；若仍有未保存数据（仍在失败或被永久拒绝），弹确认框，取消则窗口保持打开；页面已消失或对话框异常时不会困住用户。
- `App.vue`：永久错误提示改为“无法保存，请导出备份”，不再承诺“会自动重试”。`beforeunload` 对被拒绝的数据同样保持拦截。

### F4 依赖
- `requests` 2.32.3 → **2.33.0**。2.32.4 已修复 CVE-2024-47081，但 pip-audit 发现 2.32.4 仍有 CVE-2026-25645（2.33.0 修复）；已验证 2.33.0 下全部后端测试通过。
- 项目无锁文件，无需更新。其他依赖未动。

### F5 一致性与代码卫生
- 提示文案：“浏览器空间可能不足”等改为按后端模式给出原因（SQLite 模式：“数据超过本地数据库允许的单项大小上限”；仅在回退到 localStorage 时才提浏览器存储）。涉及 `app.js`、`library.js`。
- `frontend/index.html`：内联 SVG favicon（不新增文件，浏览器不再请求 `/favicon.ico`）。
- `tests/test_desktop.py`、`tests/test_app.py`：全部改用 `with open`，并新增 AST 守卫测试防回退。
- README 过时说明已更新（关闭窗口行为、写入失败行为、30 MiB 上限、Host/Origin、E2E 的 `PYTHON` 变量）。
- 旧控制器与 Vue 资源同步：`static/js/*.js` 是唯一源，`frontend/public/legacy/*.js` 由 `sync-legacy.mjs` 生成；三个文件当前逐字节一致，新增测试比对。未删除任何旧控制器文件。

## 2. 涉及文件
修改：`app.py`、`db.py`、`desktop.py`、`requirements.txt`、`README.md`、`PROJECT_STATUS.md`、`static/js/storage.js`、`static/js/app.js`、`frontend/public/legacy/storage.js`、`frontend/public/legacy/app.js`、`frontend/index.html`、`frontend/package.json`（test 脚本加入 2 个新文件）、`frontend/src/App.vue`、`frontend/src/components/practice/PracticeConfig.vue`、`frontend/src/stores/library.js`、`tests/test_app.py`、`tests/test_desktop.py`、`tests/test_storage_api.py`、`tests/test_storage_store.js`、`tests/test_data_safety.js`、`tests/e2e_storage.js`。
新增：`AUDIT_FIX_REPORT.md`、`tests/test_security.py`、`tests/test_storage_limits.js`、`tests/test_mode_labels.js`、`tests/test_hygiene.py`。
数据库结构未改；未触碰 `.env` 与用户数据库。

对既有测试的修改（均不降低断言强度）：`maxValueChars`→`maxValueBytes`（2 处）；`test_data_safety.js` 原先固定了不准确的“浏览器空间可能不足”文案，改为断言新文案来源；`test_desktop.py` 的关闭用例改为新的 `saveState` 协议（保留“轮询到写完才关闭”的断言）。

## 3. 新增测试
- `test_security.py` 19：Host（本地放行/任意端口/伪造域名/所有路由/真实 socket）、Origin（外站、look-alike、`null`、本地放行、无 Origin）、临时项目副本中 `.env` 与数据库不被任何 URL 返回（含 `..`、`%2e%2e`）、API 不回显密钥。
- `test_storage_api.py` +10：ASCII 恰好 30 MiB 通过/多 1 字节 400；汉字按字节边界（字符数小于旧限制但字节超限 → 400）；两个满额值；全是引号的满额值；请求体上限覆盖 5 键；超请求体 413；孤立代理字符 400；超限值不因放大请求体而绕过。
- `test_storage_limits.js` 31：字节计数与回退一致、前后端常量一致、30 MiB 边界（ASCII/汉字）、400/413/422 不重试、500/502/503/504/408/429/断网继续重试并恢复、逐键隔离、`retryFailedWrites`、新写入自动重试、新旧写入竞争、`whenSaved` 真假、legacy 副本同步、提示按后端模式。
- `test_mode_labels.js` 5；`test_desktop.py` +6；`test_hygiene.py` 3。
- 对 F1 与 F3 做过“故意改坏”检验：移除 Host 配置、Origin 检查、永久错误分类、字节计数、`whenSaved` 失败语义、批次拆分后，对应测试均失败。

## 4. 实际测试结果（沙箱）
| 项目 | 结果 |
|---|---|
| 后端 `unittest discover`（原 61） | **99/99 通过** |
| 前端 `npm test`（原 66） | **102/102 通过** |
| `npm run test:e2e`（jsdom 三套） | **98 项检查全部通过**（需 `PYTHON` 指向含依赖的 Python） |
| `npm run test:browser`（真实浏览器） | **未验证**：沙箱没有 Edge/Chrome，Chromium 下载被网络白名单拦截 |
| `npm audit` | 0 个漏洞 |
| `pip check` | 无依赖冲突 |
| `pip-audit -r requirements.txt` | requests 无已知漏洞；仍有 Flask 3.1.0（CVE-2025-47278、CVE-2026-27205）与 python-dotenv 1.0.1（CVE-2026-28684），见下 |

## 5. 未解决 / 未验证
1. **真实浏览器 E2E 未跑**（原 18/18 本轮无法复验）。favicon 在真实浏览器里是否不再触发 404 也未直接观察，仅验证了构建产物含 `rel="icon"`。
2. **真实 PyWebView 窗口未验证**：未安装 PyWebView，关闭确认框只用模拟窗口测试。需在 Windows 上手动验证一次：制造保存失败后关闭窗口应弹确认框，取消应保持打开。
3. **Windows 流程未验证**：未运行 `.bat` 与 `.venv\Scripts\python.exe`。
4. **Flask 3.1.0 / python-dotenv 1.0.1 有较新公告**，均按“不随意升级其他依赖”保留。可达性评估：项目不使用 Flask session、不调用 dotenv 的 `set_key/unset_key`，实际不可利用。建议在 EXE 打包前单独做一次依赖刷新（Flask ≥ 3.1.3、python-dotenv ≥ 1.2.2）并全量回归，因为打包会把版本固化进 EXE。
5. 没有专门的“重试保存”按钮：被拒绝的键会在用户再次写入时自动重试，另有 `retryFailedWrites()` 接口。如需界面入口，属于后续小功能。
6. 请求体上限约 300 MiB 是按最坏情形推导的理论值；手工构造全控制字符的 30 MiB 值（外层展开 6 倍）会得到 413，这是可接受的安全失败。
7. AI 真实对话（DeepSeek）未测试，本轮也未改动相关逻辑（E2E 使用模拟 DeepSeek）。

## 6. 是否可以进入 EXE 打包
**有条件可以。** 代码层面：F1–F5 全部完成，后端、前端、jsdom E2E、npm audit、pip check 均通过，无已知 P0/P1。进入打包前建议先完成：(a) 在有浏览器的机器上跑 `npm run test:browser`；(b) 在 Windows 上手动验证桌面窗口启动、正常关闭和“未保存时关闭”的确认框；(c) 决定是否先升级 Flask/python-dotenv（见 5.4）。
