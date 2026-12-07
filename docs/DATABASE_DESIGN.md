# 数据库与状态持久化设计

> V1 原型使用 JSON 原子写 + JSONL 事件日志，接口与下表同构；生产目标 SQLite（WAL）。
> 本文给出可直接落地的 SQLite schema。原型阶段不允许把“JSON 原型”说成“SQLite 已上线”。

## 1. 存储选型

| 方案 | 用途 | 原因 |
| --- | --- | --- |
| SQLite (WAL) | 目标主库 | 单文件、事务、跨进程读、Windows 无需服务 |
| JSON state + JSONL events | V1 原型 | 零原生依赖、易审计、便于第一阶段验证 |
| 文件日志 | Run 输出/测试证据 | 大文本不塞数据库 |

迁移路径：`StateStore` 接口保持不变，JSON 适配器 → SQLite 适配器；主键、字段、状态值一致。

## 2. 表结构

### 2.1 Projects

```sql
CREATE TABLE Projects (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  root_path     TEXT NOT NULL,
  base_branch   TEXT NOT NULL DEFAULT 'main',
  repo_url      TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  archived      INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX ux_projects_root ON Projects(root_path);
```

### 2.2 Agents

```sql
CREATE TABLE Agents (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('orchestrator','worker','tester','reviewer','integrator')),
  provider      TEXT NOT NULL,
  model         TEXT,
  status        TEXT NOT NULL CHECK (status IN ('idle','assigned','running','offline','error')),
  current_task_id TEXT REFERENCES Tasks(id),
  current_run_id  TEXT REFERENCES Runs(id),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX ix_agents_status ON Agents(status);
```

### 2.3 Tasks

```sql
CREATE TABLE Tasks (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES Projects(id) ON DELETE CASCADE,
  task_key        TEXT NOT NULL,
  input_hash      TEXT NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'worker',
  status          TEXT NOT NULL CHECK (status IN (
                    'Pending','Ready','Running','Blocked','Retrying',
                    'Review','Completed','Failed','Cancelled')),
  priority        INTEGER NOT NULL DEFAULT 0,
  file_claims     TEXT NOT NULL,              -- JSON array
  acceptance      TEXT NOT NULL,              -- JSON object
  provider        TEXT,
  model           TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0,
  max_attempts    INTEGER NOT NULL DEFAULT 3,
  repair_cycles   INTEGER NOT NULL DEFAULT 0,
  max_repair_cycles INTEGER NOT NULL DEFAULT 2,
  timeout_ms      INTEGER NOT NULL DEFAULT 300000,
  blocked_reason  TEXT,
  last_error      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  started_at      TEXT,
  completed_at    TEXT
);
CREATE UNIQUE INDEX ux_tasks_key_hash ON Tasks(project_id, task_key, input_hash);
CREATE INDEX ix_tasks_status ON Tasks(project_id, status, priority DESC, created_at);
```

### 2.4 TaskDependencies

```sql
CREATE TABLE TaskDependencies (
  task_id        TEXT NOT NULL REFERENCES Tasks(id) ON DELETE CASCADE,
  depends_on_id  TEXT NOT NULL REFERENCES Tasks(id) ON DELETE CASCADE,
  created_at     TEXT NOT NULL,
  PRIMARY KEY (task_id, depends_on_id),
  CHECK (task_id <> depends_on_id)
);
CREATE INDEX ix_taskdeps_dep ON TaskDependencies(depends_on_id);
```

### 2.5 Runs

```sql
CREATE TABLE Runs (
  id                TEXT PRIMARY KEY,
  task_id           TEXT NOT NULL REFERENCES Tasks(id) ON DELETE CASCADE,
  agent_id          TEXT NOT NULL REFERENCES Agents(id),
  provider          TEXT NOT NULL,
  model             TEXT,
  status            TEXT NOT NULL CHECK (status IN (
                      'starting','running','testing','reviewing',
                      'completed','failed','cancelled','crashed','timed_out')),
  run_token         TEXT NOT NULL,
  workspace_path    TEXT NOT NULL,
  pid               INTEGER,
  pid_started_at    TEXT,
  heartbeat_at      TEXT,
  started_at        TEXT NOT NULL,
  ended_at          TEXT,
  exit_code         INTEGER,
  error_code        TEXT,
  error_message     TEXT,
  summary           TEXT,
  log_path          TEXT,
  raw_event_path    TEXT
);
CREATE UNIQUE INDEX ux_runs_token ON Runs(run_token);
CREATE INDEX ix_runs_task ON Runs(task_id, started_at DESC);
CREATE INDEX ix_runs_status_heartbeat ON Runs(status, heartbeat_at);
```

### 2.6 Checkpoints

```sql
CREATE TABLE Checkpoints (
  id            TEXT PRIMARY KEY,
  task_id       TEXT NOT NULL REFERENCES Tasks(id) ON DELETE CASCADE,
  run_id        TEXT REFERENCES Runs(id),
  phase         TEXT NOT NULL,
  git_head      TEXT,
  summary       TEXT NOT NULL,
  data          TEXT NOT NULL,               -- JSON
  created_at    TEXT NOT NULL
);
CREATE INDEX ix_checkpoints_task ON Checkpoints(task_id, created_at DESC);
```

### 2.7 Workspaces

```sql
CREATE TABLE Workspaces (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES Projects(id) ON DELETE CASCADE,
  task_id       TEXT REFERENCES Tasks(id),
  path          TEXT NOT NULL,
  branch        TEXT NOT NULL,
  base_branch   TEXT NOT NULL,
  base_commit   TEXT,
  status        TEXT NOT NULL CHECK (status IN ('creating','active','merged','removed','broken')),
  file_claims   TEXT NOT NULL,               -- JSON array
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_workspaces_path ON Workspaces(path);
CREATE INDEX ix_workspaces_task ON Workspaces(task_id);
```

### 2.8 TestResults

```sql
CREATE TABLE TestResults (
  id            TEXT PRIMARY KEY,
  task_id       TEXT NOT NULL REFERENCES Tasks(id) ON DELETE CASCADE,
  run_id        TEXT REFERENCES Runs(id),
  command       TEXT NOT NULL,
  cwd           TEXT NOT NULL,
  exit_code     INTEGER NOT NULL,
  passed        INTEGER NOT NULL,
  duration_ms   INTEGER NOT NULL,
  stdout_path   TEXT,
  stderr_path   TEXT,
  output_digest TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX ix_testresults_task ON TestResults(task_id, created_at DESC);
```

### 2.9 Approvals

```sql
CREATE TABLE Approvals (
  id            TEXT PRIMARY KEY,
  task_id       TEXT REFERENCES Tasks(id),
  run_id        TEXT REFERENCES Runs(id),
  action        TEXT NOT NULL,
  risk          TEXT NOT NULL CHECK (risk IN ('low','medium','high','critical')),
  status        TEXT NOT NULL CHECK (status IN ('pending','approved','denied','expired')),
  requested_at  TEXT NOT NULL,
  decided_at    TEXT,
  decided_by    TEXT,
  reason        TEXT,
  payload       TEXT                          -- JSON，脱敏
);
CREATE INDEX ix_approvals_status ON Approvals(status, requested_at);
```

### 2.10 ProviderUsage

```sql
CREATE TABLE ProviderUsage (
  id            TEXT PRIMARY KEY,
  provider      TEXT NOT NULL,
  model         TEXT,
  task_id       TEXT REFERENCES Tasks(id),
  run_id        TEXT REFERENCES Runs(id),
  input_tokens  INTEGER,
  output_tokens INTEGER,
  cost_usd      REAL,
  calls         INTEGER NOT NULL DEFAULT 1,
  meta          TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX ix_usage_day ON ProviderUsage(provider, created_at);
```

### 2.11 Events

```sql
CREATE TABLE Events (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  type        TEXT NOT NULL,
  project_id  TEXT,
  task_id     TEXT,
  run_id      TEXT,
  agent_id    TEXT,
  data        TEXT NOT NULL
);
CREATE INDEX ix_events_task ON Events(task_id, seq);
CREATE INDEX ix_events_type ON Events(type, seq);
```

## 3. 状态转换表

```text
Pending   -> Ready | Blocked | Cancelled
Ready     -> Running | Blocked | Cancelled
Running   -> Review | Retrying | Failed | Blocked | Cancelled | Ready（仅崩溃恢复）
Retrying  -> Ready | Failed | Cancelled
Blocked   -> Ready | Failed | Cancelled
Review    -> Completed | Retrying | Failed | Cancelled
Completed -> (terminal)
Failed    -> (terminal)
Cancelled -> (terminal)
```

应用层必须用 `StateMachine.assertTransition(from, to)`；数据库 `CHECK` 只能保证枚举，不能保证转换合法性，所以两者都要。

## 4. 事务与写入策略

### 4.1 单写者

- Control Plane 是唯一写者；
- Dashboard 只读；
- SQLite 连接 `journal_mode=WAL`、`busy_timeout=5000`、`synchronous=NORMAL`。

### 4.2 状态变更事务

```sql
BEGIN IMMEDIATE;
UPDATE Tasks SET status='Running', started_at=? WHERE id=? AND status='Ready';
INSERT INTO Runs(...);
INSERT INTO Events(...);
COMMIT;
```

通过 `WHERE status='Ready'` 做乐观并发保护；影响行数为 0 表示状态已被其他流程改变，不能继续。

### 4.3 事件日志

- 所有状态变化、Provider 调用、测试、审批、恢复都写 Events；
- Events 只追加，不更新；
- Dashboard SSE 从 `seq` 增量读取；
- 日志保留最近 30 天/100 万条，定期归档。

## 5. 去重与幂等

1. `ux_tasks_key_hash`：同一项目/任务键/输入哈希只允许一个任务；
2. `ux_runs_token`：同一 runToken 不允许重复；
3. 测试结果 `output_digest` 用于判断同一输出是否已处理；
4. 恢复时先查 `Runs` 是否已有 completed + TestResults，若有则只补状态；
5. 合并操作以 `git commit` 是否存在为幂等依据，不重复 merge。

## 6. JSON 原型映射

| SQLite | JSON 文件 |
| --- | --- |
| 表 | `state.json` 中的数组 |
| Events | `data/events.jsonl`（append-only） |
| TestResults stdout | `runs/<runId>/*.log` |
| Checkpoints.data | JSON 对象 |
| ProviderUsage | `state.json` |

`StateStore` 接口：

```ts
interface StateStore {
  load(): Promise<void>;
  save(): Promise<void>;
  createTask(task): Promise<void>;
  updateTaskStatus(id, from, to, patch?): Promise<void>;
  createRun(run): Promise<void>;
  updateRun(id, patch): Promise<void>;
  addCheckpoint(cp): Promise<void>;
  addTestResult(tr): Promise<void>;
  addEvent(event): Promise<void>;
  listTasks(filter?): Task[];
}
```

原型 JSON 写入必须：临时文件 → fsync → rename，避免半写状态。

## 7. 恢复查询

启动时：

```sql
SELECT * FROM Tasks WHERE status IN ('Running','Retrying','Review');
SELECT * FROM Runs WHERE status IN ('starting','running','testing','reviewing');
SELECT * FROM Workspaces WHERE status='active';
```

对每个 Running Run：

- 校验 PID 是否仍属于本应用（记录 `pid_started_at`）；
- 心跳超过阈值 → `crashed`；
- 任务回 `Ready` 或按重试策略；
- 释放 Workspaces 的声明；
- 如果已有 TestResults 通过 → 补 `Completed`，不重跑。

## 8. 数据保留

- Events：30 天或 100 万条；
- Runs 日志：30 天；
- 成功 Workspace：合并后保留 7 天，可配置；
- 失败 Workspace：保留到人工清理，便于复盘；
- Secrets：永不写入数据库。
