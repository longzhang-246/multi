# T07 文件安全与并发冲突专项验证

日期：2026-12-02  
结论：**路径/目录冲突/大小写通过；junction/symlink 未在 3.0 测试中重跑**

## 代码

```text
src/core/multi3/reservations.ts
src/core/multi3/files.ts
src/core/multi3/preview.ts
src/core/multi3/operations.ts
```

## 数据库

```text
file_reservations
file_access_log
```

## 测试

```text
node dist/tests/multi3/reservations.test.js PASS
node dist/tests/multi3/preview.test.js      PASS
node dist/tests/multi3/operations.test.js   PASS
```

日志：`logs/multi3/*.log`。

## 已验证

- 同一文件第二次 reservation 失败。
- 目录 `src` 与子文件 `src/a.txt` 冲突。
- 大小写/斜杠不同写法归一到同一路径。
- 项目外 `..` 被拒绝。
- FileGuard 读写权限缺失被拒绝。
- 文件访问审计记录 allowed/denied。
- Preview 拒绝 `.git`、`node_modules`、绝对路径、大小限制。
- 过期 reservation 可回收。
- 释放必须 owner 匹配。

## 未验证

1. 3.0 测试没有创建真实 junction/reparse point；只在第二轮审计中做过 junction，未在本轮 3.0 测试重跑。
2. symlink 创建受 Windows 权限限制，未验证。
3. 没有真实 Worker 进程持有锁时崩溃的锁恢复测试；只有服务层过期回收。
4. 没有 UNC 路径的 3.0 自动化测试。
5. 目录级 reservation 与实际文件写入的联动未测。

## 重点问题回答

**同文件/目录子文件冲突能否阻止？**

服务层可以，测试通过。  
Junction/symlink/UNC 场景标记未验证，不能宣称全部 Windows 文件系统场景通过。
