# 写入入口审计（e957158）

## Multi3 统一门禁（已覆盖）

| 入口 | 是否写 | 审批/门禁 | 真实路径 | 审计 | 回滚 |
|---|---|---|---|---|---|
| File Plugin create/write/modify/delete | 是 | PluginGate + ProjectModeService + BOSS approval | safePath + realpath | audit.append | backup/rollback |
| Git Plugin add/commit/branch-create | 是 | 同上 | worktree | audit.append | Worktree |
| Test Plugin | 否（仅执行/日志） | sandbox + 考试/联合考试 | worktree | plugin evidence | N/A |
| Auto Runner | 是 | ProjectMode + Worktree | worktree + realpath | AutoRunner evidence | Worktree 保留/失败清理 |
| ProjectModeService rollback | 是 | BOSS approval 范围 | realpath 范围 | audit | backup |

### Worktree 统一

- `ProjectModeService.set('modify')` 必须建立 Git Worktree；无 Git 的 existing 项目抛 `PROJECT_WORKTREE_REQUIRED`。
- `PluginGate.project()` 对非插件池项目返回 `executionRoot()`，即 Worktree。
- `project-worktree-plugin.test.ts` 验证 File Plugin 写 Worktree，原项目不变。
- Auto Runner 每任务独立 Worktree，不直接写原项目。

## 未覆盖/需禁止（PARTIAL）

| 入口 | 状态 | 说明 |
|---|---|---|
| 旧 2.x `src/core/agent-runtime.ts` | OUT_OF_MULTI3 | 旧编排写入，未接 Multi3 ProjectMode；Multi3 现有项目模式下不得调用 |
| 旧 2.x `src/worker/worker-main.ts` | OUT_OF_MULTI3 | Worker 文件写入，未接 Multi3 门禁 |
| 旧 2.x `src/core/workspace.ts` | OUT_OF_MULTI3 | WorkspaceManager 写入，未接 Multi3 门禁 |
| 旧 `src/server.ts` 文件/迁移入口 | OUT_OF_MULTI3 | 旧 API/迁移，不属于 Multi3 项目接管链路 |
| IPC/Studio 旧命令 | OUT_OF_MULTI3 | 旧 UI/IPC，未接 Multi3 门禁 |

这些入口在 Multi3 现有项目模式下**明确禁止使用**；未宣称全部统一。若要把 2.x 项目迁移到 Multi3 接管，必须先统一接入 `ProjectModeService`/`FileGuard` 并补反向测试。

## 反向测试

```text
File Plugin 未授权写 → PROJECT_READ_ONLY / PROJECT_PATH_OUT_OF_SCOPE
File Plugin 写 existing modify → Worktree，原项目不变
Auto Runner 原目录写 → 不执行，Worktree
审批过期/重放/范围外/软链接 → 拒绝
合法连续 10 文件 → 成功（currentHash）
外部修改 → PROJECT_BASELINE_DRIFT
```
