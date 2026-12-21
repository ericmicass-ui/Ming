<<<<<<< HEAD
# SpeakMate｜AI 英语口语陪练

SpeakMate 是一个本地运行的英语口语练习工具。当前版本开始迁移到 **Vue 3 + Vite** 前端，继续使用 **Python Flask + DeepSeek API** 后端。

## 当前技术架构

- 前端：Vue 3、Vite、原有 CSS
- 后端：Python、Flask
- AI：DeepSeek API
- 学习数据：本机 SQLite 文件 `data/speakmate.db`（由 `db.py` 管理）；前端读写统一经过 `static/js/storage.js`（`window.SpeakMateStorage`），启动时整体载入内存、写入后台落库；连不上服务时自动退回浏览器 `localStorage`
- 桌面端：`desktop.py` 用 PyWebView 把本地 Flask 放进原生窗口（第六批）；不装 PyWebView 或加 `--browser` 时退回系统浏览器

## Windows 启动

1. 安装 Python 3.10+、Node.js 18+（包含 npm）。
2. 复制 `.env.example` 为 `.env`，填写 `DEEPSEEK_API_KEY`。
3. 双击 `start_windows.bat`。
4. 首次启动会安装 Python / Vue 依赖并构建 Vue 前端；请保持启动窗口打开。

## 桌面窗口（PyWebView）

先用 `start_windows.bat` 跑一次（建 `.venv` 并构建前端），之后双击 **`start_desktop.bat`**，或手动：

```bash
pip install -r requirements-desktop.txt
python desktop.py            # 原生窗口
python desktop.py --browser  # 不用 PyWebView，打开系统浏览器
```

- 服务只监听 `127.0.0.1`，并只接受 `Host` 为 `127.0.0.1` / `localhost` 的请求（防 DNS rebinding），带有非本地 `Origin` 的 `/api/` 请求会被拒绝（403）；`PORT` 被占用时自动换空闲端口；若已有 SpeakMate 在该端口运行（如 `start_windows.bat`），窗口直接复用它，关闭窗口**不会**关掉它。
- 关闭窗口前会等待后台落库完成（最多 5 秒）。若仍有数据没存进数据库（数据库暂时写不进去，或服务器永久拒绝了某次写入），会弹窗询问是否仍要关闭，选“取消”可回到程序先导出备份——不会把未保存的数据当作已保存。
- 路径集中在 `paths.py`：源码运行时 `.env`、`data/` 仍在项目目录（数据不变）；打包为 EXE 后改用 `%APPDATA%\SpeakMate`（可用 `SPEAKMATE_HOME` 覆盖）。

## 手动开发

终端一：

```bash
python app.py
```

终端二：

```bash
cd frontend
npm install
npm run dev
```

Vite 开发服务器地址是 **`http://127.0.0.1:5173/static/vue/`**（因为配置了 `base: '/static/vue/'`，直接访问根路径 `/` 会被重定向或提示），`/api` 请求会代理到 Flask 的 `http://127.0.0.1:5000`。

生产构建：

```bash
cd frontend
npm install
npm run build
```

构建产物输出到 `static/vue/`，Flask 只提供这份 Vue 页面；尚未构建时 `/` 返回 503 和构建提示。`start_windows.bat` / `start.sh` 每次启动都会重新构建（约 2 秒），确保界面与源码一致。

**旧版控制器的唯一源文件是 `static/js/app.js`、`static/js/utils.js`、`static/js/storage.js`（加载顺序：utils → storage → app）。** `frontend/public/legacy/` 下的副本由 `npm run dev` / `npm run build` 自动同步生成，请不要手工修改。

## 前端结构

Vue 3 + Vite 是唯一的界面。迁移按"够用就停"收尾，现状如下：

- **Vue 负责**：侧栏导航、练习大厅、对话窗口、数据 store（`stores/library.js`）、以及练习历史 / 我的收藏 / 今日复习三个弹窗视图（`components/modal/`，由 `modalViews.js` 挂载进弹窗外壳）。
- **旧版控制器（`static/js/app.js`，约 600 行）负责**：练习会话与 AI 请求、学习统计、设置与备份、错题记忆、复盘渲染、使用说明，以及弹窗外壳（标题、焦点陷阱、Esc、防"慢响应覆盖弹窗"的令牌）。以后改到哪块再顺手迁到 Vue，不再单独安排迁移批次。
- 两边通过 `window.SpeakMateLegacy / SpeakMateLibrary / SpeakMateViews / SpeakMateChat / SpeakMatePractice / SpeakMateStart` 桥接；`stats` 在两边是同一个响应式对象。

## 现有功能

- 五类生活/工作场景练习与自定义场景
- A2 / B1 / B2 难度与中文辅助、英文沉浸、面试练习模式
- 主对话、独立知识助手、AI 纠错和结束复盘
- 纯文字练习：**没有语音功能**（朗读、语音输入、跟读识别已在第六批有意移除；有守卫测试防止回归）
- 练习历史、收藏短语、错题记忆、间隔复习、学习统计
- JSON 数据导入导出

## 数据与隐私

- API Key 保存在项目根目录 `.env`，不要分享该文件。
- 练习对话会发送给 DeepSeek API。
- 历史、收藏、统计、主题保存在项目目录下的 `data/speakmate.db`（已加入 `.gitignore`，只在本机，不上传）。清理浏览器站点数据不再影响它；**备份就是复制这个文件**（也可继续用设置页的“导出完整备份”）。
- 首次用新版启动时，会自动把浏览器 `localStorage` 里的旧数据导入数据库（只导入一次，且不覆盖数据库已有内容）；浏览器里的原数据不会被删除，留作备份。
- 练习历史最多保留最近 100 条（超出时会提示，请定期导出备份）；若已存的历史数据损坏，会先另存为 `speakmate_sessions_unreadable` 再写入新记录，不会被无声覆盖。
- 单个存储值上限为 30 MiB（按 UTF-8 字节计，前端与 `db.py` 一致；一个汉字 3 字节）。
- 写入数据库临时失败时（断网、超时、HTTP 5xx / 408 / 429、磁盘满、文件被占用等），数据保留在当前页面并每 2 秒自动重试，同时弹出提示。
- 被服务器永久拒绝时（HTTP 400 / 413 / 422 等客户端错误），不再自动重试：数据仍保留在当前页面、不会被丢弃，界面提示“无法保存”，请先在设置里导出完整备份；之后对该项再次写入即会重新尝试保存。此时请不要关闭页面。
- 尚未集成 PyInstaller（下一批：Windows EXE 打包）。

## 测试

```bash
# 后端（Flask 路由、AI 返回格式、上游故障、限流等）
python -m unittest discover -s tests -v

# 前端单元/静态回归
cd frontend && npm test

# 端到端若系统 python3 缺依赖，可指定项目虚拟环境：PYTHON=../.venv/bin/python（Windows：..\.venv\Scripts\python.exe）

# 端到端：真实 Flask + 模拟 DeepSeek + 真实 Vue 打包产物（jsdom，无需 API Key 和网络）
npm run test:e2e          # 主流程 + 弹窗/页面切换/竞态/数据保护
npm run test:e2e:modals   # 只跑弹窗/页面切换/竞态/数据保护
npm run test:e2e:storage  # 只跑存储层：主题、历史导入/删除、完整备份导入与回滚、SQLite 迁移/持久化/写入失败恢复
```

jsdom 不会排版：样式/布局、真实 DeepSeek 对话需要手动验证。

## 文档

- `PROJECT_STATUS.md`：当前架构、数据存储、测试结果、已知问题与下一批任务（每轮更新）。
- `docs/历史修复记录/`：此前各轮修复说明与旧阶段日志（归档）。