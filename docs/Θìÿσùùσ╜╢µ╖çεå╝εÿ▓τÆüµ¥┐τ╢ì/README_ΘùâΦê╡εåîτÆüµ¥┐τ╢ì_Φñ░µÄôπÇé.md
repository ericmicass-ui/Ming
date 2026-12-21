# README 阶段记录（归档）

> 以下是 2026-12-17 第四阶段之前写在 README 里的阶段日志，仅作历史参考，**其中的“验证记录/未验证”描述已过期**（例如 `src/api/` 已在后续被移除）。当前状态请看根目录 `PROJECT_STATUS.md`。

## 第二阶段：练习大厅 Vue 化

本阶段将练习大厅的交互状态迁移到 Vue 3：

- `src/stores/practice.js`：统一管理主题、难度、练习模式、场景描述、加载状态和错误提示。
- `src/api/request.js`、`src/api/practice.js`：封装 JSON 请求和场景创建接口。
- `src/components/practice/SceneSelector.vue`：主题选择。
- `src/components/practice/PracticeConfig.vue`：难度、模式和场景描述。
- `src/components/practice/PracticeHome.vue`：练习大厅页面。
- 旧版对话控制器保留为兼容层，通过 `window.SpeakMateStart(config, result)` 接收 Vue 已生成的场景结果，继续初始化当前练习会话。

本阶段没有迁移主对话、知识助手、历史、收藏、统计和设置模块；这些仍由原有控制器处理。为兼容旧历史恢复流程，保留了隐藏的旧 DOM 容器，后续迁移历史模块时再移除。

### 本阶段验证记录

- `node --check`：旧版 `app.js` 和 Vue store JavaScript 语法检查通过。
- `node --test tests/test_utils.js`：5 项测试通过。
- `app.py` Python 源码编译检查通过。
- **Vite production build 尚未验证**：当前执行环境没有安装前端依赖，离线 npm 缓存也缺少 `@vitejs/plugin-vue`。请在 Windows 项目目录执行 `cd frontend && npm install && npm run build`。
- Flask 单元测试未能运行：当前执行环境缺少 Flask 依赖。请在已安装项目 `requirements.txt` 的环境中执行 `python -m unittest discover -s tests -v`。


## Vue 第三阶段：主对话工作台

主对话消息列表、输入框、发送交互、忙碌状态、错误提示和本轮反馈已由 Vue 组件渲染：
- `frontend/src/components/chat/ChatWindow.vue`
- `frontend/src/stores/chat.js`

现有 Flask `/api/chat`、练习上下文历史、复盘、本地会话保存和知识助手独立上下文仍由原有控制器维护，通过 `window.SpeakMateChat` 与 Vue 工作台同步。这样保留了既有数据结构，避免本阶段同时改动后端协议和本地历史格式。

构建命令仍为：
```bash
cd frontend
npm install
npm run build
```

注意：本阶段尚需在目标 Windows 环境验证完整 Vite 构建、浏览器实际对话和语音输入。

## 2026-12-17 稳定性细化

- 练习会话写入浏览器本地存储失败时，会显示明确提示，提醒用户导出备份并检查浏览器空间。
- 完整备份导入增加文件大小、数据结构、会话数量和消息内容校验；导入前保留旧数据，写入失败时尝试回滚。
- 历史记录 JSON 导入增加 10 MB 文件限制，并规范化场景、难度、模式、轮数和消息字段。
- AI 请求增加 125 秒超时提示；网络断开时显示本地服务连接提示，避免界面长时间无反馈。
- 复盘重试会继续携带学习记忆上下文。

新增的数据安全静态回归测试：

```bash
node --test tests/test_utils.js tests/test_history_restore.js tests/test_data_safety.js
```


## 2026-12-17 Vue 第四阶段：侧边栏导航迁移

本轮先迁移导航层，暂不一次性重写历史、收藏、统计和设置的业务逻辑：

- `frontend/src/components/AppSidebar.vue` 改为 Vue 管理导航项目、点击事件、当前选中状态和 `aria-current`。
- Vue 通过 `window.SpeakMateLegacy` 调用现有历史、收藏、统计和设置模块，避免在迁移导航时重复实现数据逻辑。
- 旧版控制器通过 `speakmate:navigate` 事件同步导航状态；从练习工作台返回大厅、打开历史/收藏/统计/设置时，侧边栏状态保持一致。
- 移除旧版控制器对五个侧边栏导航按钮的 `onclick` 赋值，避免覆盖 Vue 事件。工作台“返回练习大厅”仍保留原有未结束练习确认逻辑。
- 同步 `static/js/app.js` 与 `frontend/public/legacy/app.js`，避免 Flask 运行资源和 Vite 构建资源产生差异。

本轮同时补齐了上个稳定性版本中未落实到代码的几项保护：本地会话写入失败提示、完整备份导入大小/结构校验与回滚、复盘重试携带学习记忆、恢复历史时同步清空 Vue 输入状态。AI 请求统一增加 125 秒超时。

### 本轮验证

- `node --test tests/test_data_safety.js tests/test_history_restore.js tests/test_utils.js tests/test_vue_navigation.mjs`：16 项通过。
- `node --check static/js/app.js` 与 `node --check frontend/public/legacy/app.js`：通过。
- `python -m py_compile app.py prompts.py`：通过。
- Vite 构建未验证：当前环境安装前端依赖超时，未成功取得 Vite 依赖。
- `tests/ui_smoke.js` 需要 `jsdom`，当前依赖未安装，因此未执行。

### 下一步

下一轮迁移练习历史模块：先将历史列表、搜索、空状态和会话卡片渲染交给 Vue；恢复、删除、导入/导出仍通过兼容接口调用现有数据控制器，确认稳定后再逐步迁移数据读写。
