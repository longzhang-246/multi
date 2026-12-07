# Multi 3.0 发布候选收口（RC.7）

日期：2026-12-06  
分支：`fix/multi3-system-takeover`  
提交：`1ec1f11`（本文件提交后以标签为准）  
发布门：`130/130 PASS`

## 任务包

```text
子任务：17
CLOSED：17
TODO：0
PARTIAL：0
BLOCKED_PARTIAL：0
```

台账：

- `docs/multi-3.0/MASTER-REMAINING-TASKS.md`
- `docs/multi-3.0/MASTER-REMAINING-TASKS.json`

## 关键证据

| 项 | 证据 |
|---|---|
| 真实 AI 开发 | `docs/evidence/real-ai-acceptance.json`：DeepSeek 计划 → 修复 → 测试 PASS → 独立审查 PASS |
| 双项目 OS 隔离 | `docs/evidence/vm-os-isolation.txt` / `.png`：m3alpha/m3beta 跨项目读取均被拒绝 |
| VM 运行画面 | `docs/evidence/vm-multi-worker-desktop.png`、`docs/evidence/vm-notepad-live-preview.png` |
| 实时预览 | `dashboard/vm-preview.html` + `scripts/vm-preview-capture.ps1` |
| 现有项目二次开发 | `tests/multi3/project-worktree-plugin.test.ts`（导入/基线/Worktree/BUG/功能/编译/测试/审批应用/回滚） |
| 大产物回传 | `tests/worker-job-resume-e2e.test.ts`、`tests/worker-job-node-e2e.test.ts` |
| 崩溃恢复 | `docs/multi-3.0/MASTER-REMAINING-TASKS.md` + worker 测试集 |

## 已包含

```text
安全执行架构 06/07/09
真实 AI 开发闭环
现有项目二次开发
双项目 OS 级隔离
崩溃恢复
大脑稳定性/三关口
考试岗位
群聊权限
真实进度/证据门禁
运行预览
Apple Design 基础层
```

## 明确未包含（正式发布流程）

```text
MSI 安装包
代码签名
合并 main
正式 2.2.85 数据迁移
正式发布公告
```

这些需要单独授权和签名证书，本轮没有执行。

## 已知边界

- 真实 AI 验收是受控临时项目，不是完整客户项目。
- OS 隔离测试使用 VM 内两个本地测试账号。
- 实时预览为只读 Hyper-V 帧缓冲，不提供远程控制。
- Apple Design 视觉核对基于静态 HTML/CSS，未做浏览器截图矩阵。

## 复现

```powershell
npm ci
npm run test:release
node scripts/real-ai-acceptance.js
```

真实 AI 脚本读取本机 `Multi-AI Studio` 设置副本，不打印 Key。
