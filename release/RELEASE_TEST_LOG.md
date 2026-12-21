# SpeakMate 发布测试记录

状态只有三种:已通过 / 未通过 / 未验证。

## A0 基线冻结:未验证(缺 Windows 端版本)

- 日期:2026-12-21
- 机器:Linux 沙箱(不是 M1–M4),Python 3.12.3,Node 22.24.0,npm 10.9.9
- 源文件:SpeakMate_第九阶段修复版_20261221.zip
- SHA256:4293bcd610c662bb3c10526589b39b0113cb98badaee04121f220d1e70194a4e
- 标签:baseline-phase9(ZIP 内容原样,未改代码;全新克隆与工作目录内容一致)
- 回滚快照:原始 ZIP 即本标签的快照,请存放在仓库之外
- 依赖实际版本:logs/pip_freeze.txt
- 待补:M1 的 Windows、Python、Node、npm、WebView2 版本(运行 release/collect_env.ps1)
- 备注:docs/ 下的目录和文件名在 ZIP 内已是乱码,本次原样保留

## 沙箱参考结果(不能代替 A2 在 M1 上的回归)

前置:全新 venv 装 requirements.txt;frontend 下 npm ci、npm run build、npm run build:e2e。

| 套件 | 发现 | 执行 | 通过 | 失败 | 跳过 | 命令 | 日志 |
|---|---|---|---|---|---|---|---|
| 后端 unittest | 99 | 99 | 99 | 0 | 0 | python -m unittest discover -s tests -v | logs/backend.log |
| 前端 node --test | 102 | 102 | 102 | 0 | 0 | node --test(文件同 npm test,TAP 输出) | logs/node.log |
| e2e_vue | 23 | 23 | 23 | 0 | 0 | node tests/e2e_vue.js | logs/e2e_vue.log |
| e2e_modals | 31 | 31 | 31 | 0 | 0 | node tests/e2e_modals.js | logs/e2e_modals.log |
| e2e_storage | 44 | 44 | 44 | 0 | 0 | node tests/e2e_storage.js | logs/e2e_storage.log |
| 浏览器 E2E | 18 | 0 | - | - | - | 未执行 | - |

npm audit:0 项(logs/npm_audit.log)。pip check:干净(logs/pip_check.log)。
pip-audit(本日较早在同一沙箱对 requirements.txt 执行,未存日志):Flask 3.1.0、python-dotenv 1.0.1 有已知漏洞,B1 处理。

## 其余项目

A1–A4、H1–H8:未验证。
