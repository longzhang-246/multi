# C 模式架构：后台多 Agent + 独立可视化操作窗口

> 状态：**P2-V00/V01 已实现；C1（ConPTY 独立终端 + 多窗口 detach/attach）已验证；C2/C3 未实现。**
> 适用范围：Windows 10/11 桌面端 Multi-AI Dev Console
> 前置约束：不影响 P2-02（Provider v2）、P2-05（进程监管）的开发顺序
> 核心原则：**独立窗口 ≠ 独立桌面；独立桌面 ≠ 独立输入设备。不能伪造多鼠标指针。**

## 1. 结论先行

### 1.1 能做什么

| 能力 | 可行性 | 说明 |
| --- | --- | --- |
| 后台多 Agent 无鼠标执行 | ✅ 现在就能 | 文件/命令/测试；默认模式 |
| 每个 Agent 独立终端窗口 | ✅ 可做 | ConPTY 伪终端；窗口只是观察/终端输入，不依赖物理鼠标 |
| 每个 Agent 独立可视化窗口 | ✅ 可做 | Electron 多窗口；关闭窗口不终止任务 |
| 观察终端/文件读写/代码编辑 | ✅ 可做 | 事件流 + diff + 终端字节流 |
| 单桌面 GUI 自动化（真实鼠标键盘） | 🟡 有限 | 同一时刻只能一个 Agent 持有输入租约；其他窗口只读观察 |
| 多 Agent 同时独立 GUI 鼠标键盘 | ❌ 单 Windows 会话不可行 | 必须独立会话/虚拟机；不能靠 CreateDesktop 伪造 |
| Windows 独立桌面会话 | 🟡 研究/适配 | CreateDesktop 可隔离窗口，但不能同时接收输入；真正的并行 GUI 需 RDS/多会话/VM |

### 1.2 平台事实

微软官方文档明确：

> “The desktops associated with the interactive window station, Winsta0, can be made to display a user interface and receive user input, but only one of these desktops at a time is active.”
>
> — [Microsoft Learn: Desktops](https://learn.microsoft.com/en-us/windows/win32/winstation/desktops)

因此：

- `CreateDesktop()` 可以创建隐藏桌面，但只有 active desktop 可见并接收输入；
- `SendInput` 在非 active desktop 上不会把输入送到目标窗口；
- 多个窗口/多个指针只是 UI 层，不等于多个 OS 输入环境；
- Windows Sandbox 官方明确“当前不允许多个实例同时运行”（[Windows 沙盒](https://learn.microsoft.com/zh-cn/windows/security/application-security/application-isolation/windows-sandbox/)），不能作为多 Agent 并行 GUI 的默认后端；
- 真正的并行 GUI 输入环境需要独立 Windows 会话（Windows Server/RDS、AVD）或独立虚拟机（Hyper-V 等）。

**本设计不会用“多个假鼠标指针”冒充多个独立桌面。**

---

## 2. 三种能力必须分开

第二阶段报告要求明确区分以下三种能力，C 模式按这三层设计：

### 2.1 后台代码执行（Background / Headless）

**定义**：Agent 在 worktree 内读写文件、执行终端命令、跑测试；不操作真实鼠标键盘。

- 默认运行模式；
- 无 GUI 依赖；
- 可并行（受 worktree/fileClaims/concurrency 限制）；
- 现状：已实现（scripted 验证；真实 Provider 待 Key/额度）。

**不承诺**：后台 Agent 能看到/操作桌面窗口。

### 2.2 终端可视化（Terminal Visualization）

**定义**：每个 Agent 有一个 ConPTY 伪终端；独立窗口渲染终端输出，可观察命令、stdout/stderr、测试过程；人工可在终端输入。

- 使用 Windows Pseudoconsole（ConPTY），参考 [Microsoft Learn: Creating a Pseudoconsole session](https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session)；
- 每个 Agent 独立 PTY/进程树；
- 窗口关闭 = 停止观察，不终止后台任务/PTY（可重新附着）；
- 终端输入走 PTY 输入通道，不占用物理鼠标；
- 可并行，多 Agent 互不抢桌面输入；
- 这是 C 模式默认的可视化层。

**边界**：终端不是 GUI 自动化；不能点击任意 Windows 应用。

### 2.3 完整 GUI 自动化（Full GUI Automation）

**定义**：Agent 通过真实 Windows 桌面操作 GUI 应用：鼠标移动/点击、键盘输入、窗口切换、截图/观察。

分两种后端：

#### C2：共享桌面 + 独占输入租约（Shared Desktop, Serialized Input）

- 所有 GUI Agent 都在当前交互式桌面（Winsta0\Default）上操作；
- 每个 Agent 有自己的应用窗口/会话；
- **同一时刻只有一个 Agent 持有全局鼠标/键盘租约**；
- C2 的键盘、鼠标、剪贴板必须作为**一个原子租约**获取，禁止拆分给不同 Agent；
- 其他 Agent 的窗口是只读观察，不能注入输入；
- 人工接管时先暂停该 Agent 的自动操作，再转移租约；
- 可观察真实屏幕/窗口；但不能“多个 Agent 同时用鼠标”；
- 不使用假指针；Dashboard 明确显示“输入租约持有者”。

#### C3：隔离桌面后端（Isolated Session, True Parallel）

- 每个 Agent 一个独立 Windows 会话/虚拟机：
  - Windows Server RDS/AVD 多会话；
  - Hyper-V/VMware/VirtualBox 虚拟机；
  - 未来的 Windows Sandbox 多实例（当前不支持）；
- 每个会话有独立桌面、输入队列、登录用户；
- 可通过每会话的远程协议/虚拟化 API 独立注入键鼠、抓屏；
- 才能满足“多个 Agent 同时独立 GUI 操作”；
- 资源/授权/镜像成本高，属于可选后端，不是默认安装能力。

**结论：C2 能满足“独立窗口 + 不抢输入”，但不能满足“同时独立 GUI”；C3 才能满足后者，需要额外的 OS/虚拟化基础设施。**

### 2.4 各层能观察到什么

| 能力 | C0 后台 | C1 终端 | C2 共享桌面 GUI | C3 隔离会话 |
| --- | --- | --- | --- | --- |
| 终端命令/输出 | 事件日志 | ✅ PTY 全量 | 取决于是否开终端 | ✅ |
| 文件读写/diff | ✅ | ✅ | ✅ | ✅ |
| 代码编辑 | diff | 编辑器/终端 | 取决于打开的应用 | ✅ |
| 鼠标轨迹/点击 | 无 | 无（终端键盘） | ✅ 真实光标 + 输入日志 | ✅ 每会话真实光标 |
| 键盘输入 | 命令参数/事件 | ✅ 终端键盘 | ✅ 仅租约持有者 | ✅ 每会话 |
| 实时画面 | 无 | 终端文本 | 窗口/屏幕捕获 | 每会话抓屏 |
| 多个 Agent 同时操作 GUI | 不适用 | 不适用 | ❌ 只读观察 | ✅ |
| 关闭窗口是否停任务 | 不适用 | ❌ 不停 | ❌ 不停 | ❌ 不停 |

> C1 的“终端输入”是写 ConPTY 输入通道，不是物理键盘；因此不触发 InputBroker，不会和 GUI 抢输入。

---

## 3. C 模式运行模型

```
┌─────────────────────────────────────────────────────────────┐
│ Default: Background Control Plane                          │
│  Scheduler → Agent Runtime → worktree / commands / tests   │
│  （不依赖鼠标；始终运行）                                    │
└───────────────────────┬─────────────────────────────────────┘
                        │ on demand
        ┌───────────────┼────────────────┐
        ▼               ▼                ▼
  C1 Terminal      C2 Shared GUI     C3 Isolated GUI
  ConPTY window    input lease       RDS/VM session
  独立窗口          单桌面串行         独立桌面/输入
  可并行            可观察不可并行     可真正并行
```

- **默认**：后台执行；
- **按需**：Agent 可请求 `openVisualSession()`；
- **窗口关闭**：只 detach 观察窗口，不停止任务；
- **人工接管**：暂停 Agent 自动输入，取得租约；
- **所有操作**：VisualActionLog 追加记录，可追溯。

---

## 4. 核心接口设计

> 以下是接口契约，不代表已实现。实现时放在独立模块 `src/core/visual/`，不修改 P2-02/P2-05 的现有接口。

### 4.1 会话类型

```ts
export type VisualSessionKind = 'terminal' | 'editor' | 'browser' | 'desktop';
export type VisualBackendKind = 'conpty' | 'shared-desktop' | 'isolated-session';
export type VisualSessionState =
  | 'created'
  | 'starting'
  | 'running'
  | 'detached'   // 窗口关闭，后台/PTY 继续
  | 'paused'     // 人工接管/审批
  | 'stopped'
  | 'failed';

export interface VisualSession {
  id: string;
  agentId: string;
  taskId?: string;
  kind: VisualSessionKind;
  backend: VisualBackendKind;
  state: VisualSessionState;
  windowId?: string;
  capabilities: VisualCapabilities;
  createdAt: string;
  lastSeenAt: string;
  logPath: string;
}

export interface VisualCapabilities {
  observeFrames: boolean;
  observeTerminal: boolean;
  injectKeyboard: boolean;
  injectMouse: boolean;
  independentInput: boolean; // 只有 C3 为 true
  parallelSafe: boolean;
}
```

### 4.2 VisualSessionManager

```ts
export interface VisualSessionManager {
  create(input: {
    agentId: string;
    taskId?: string;
    kind: VisualSessionKind;
    backend?: VisualBackendKind;
    window?: { width: number; height: number };
  }): Promise<VisualSession>;

  get(sessionId: string): VisualSession | undefined;
  list(agentId?: string): VisualSession[];

  /** 只关闭观察窗口，不停止后台任务/PTY/桌面会话 */
  detachWindow(sessionId: string): Promise<void>;

  /** 显式停止：需审批/二次确认，同时暂停 Agent */
  stop(sessionId: string, reason: string): Promise<void>;

  /** 人工接管：先暂停 Agent 自动输入，再申请输入租约 */
  takeover(sessionId: string): Promise<TakeoverResult>;

  /** 释放接管：先释放租约，再恢复 Agent（可选自动） */
  releaseTakeover(sessionId: string): Promise<void>;
}
```

### 4.3 Backend 接口

```ts
export interface VisualBackend {
  readonly kind: VisualBackendKind;
  capabilities(): VisualCapabilities;

  create(spec: VisualSessionSpec): Promise<VisualSessionHandle>;
  start(handle: VisualSessionHandle): Promise<void>;
  capture(handle: VisualSessionHandle): Promise<VisualFrame>;
  sendInput(handle: VisualSessionHandle, event: VisualInputEvent): Promise<void>;
  resize(handle: VisualSessionHandle, cols: number, rows: number): Promise<void>;
  stop(handle: VisualSessionHandle): Promise<void>;
}

export interface VisualFrame {
  sessionId: string;
  at: string;
  width: number;
  height: number;
  format: 'jpeg' | 'png' | 'webp';
  data: Buffer; // 通过 WebSocket/SSE 二进制发送，不写数据库
  cursor?: { x: number; y: number; visible: boolean }; // 真实光标，不伪造
}
```

后端实现：

| Backend | 观察 | 输入 | 并行 |
| --- | --- | --- | --- |
| `conpty` | 终端字节流 | 终端键盘 | ✅ 独立 PTY |
| `shared-desktop` | 窗口/屏幕捕获 | 全局 InputBroker 租约 | ❌ GUI 串行 |
| `isolated-session` | 每会话抓屏 | 每会话虚拟键鼠 | ✅（需 RDS/VM） |

### 4.4 InputBroker（解决输入争抢）

```ts
export type InputDevice = 'keyboard' | 'mouse' | 'clipboard';

export interface InputLease {
  id: string;
  ownerAgentId: string;
  ownerSessionId: string;
  devices: InputDevice[];
  acquiredAt: string;
  expiresAt: string; // 防僵尸租约
}

export interface InputBroker {
  /** 只有租约持有者能注入鼠标/键盘 */
  acquire(sessionId: string, devices: InputDevice[], ttlMs?: number): Promise<InputLease>;
  renew(leaseId: string): Promise<InputLease>;
  release(leaseId: string): Promise<void>;
  current(): InputLease | null;
  onLeaseChange(cb: (lease: InputLease | null) => void): () => void;
}
```

规则：

1. 全局同一设备同一时刻**最多一个租约**；
2. C2 共享桌面 GUI 必须原子获取 `keyboard + mouse + clipboard`，禁止把键鼠拆给不同 Agent；
3. 申请者排队，先到先得；不允许抢占（人工接管除外，需显式转移）；
4. 租约过期自动释放，并记录事件；
5. 非租约持有者的输入请求返回 `input_lease_denied`，窗口只读；
6. **不实现“假光标”多指针**；界面上只有真实 active desktop 的指针。

### 4.5 人工接管与 Agent 暂停

```ts
export interface TakeoverResult {
  sessionId: string;
  lease: InputLease;
  pausedTaskId?: string;
  previousAgentState: 'running' | 'idle' | 'paused';
}

export interface HumanTakeover {
  take(sessionId: string): Promise<TakeoverResult>;
  release(sessionId: string): Promise<void>;
}
```

接管顺序（强制）：

```
1. 请求接管
2. 暂停对应 Agent 的自动输入（AgentRuntime.pauseInput）
3. 等待当前输入动作完成/取消
4. 获取输入租约
5. 窗口切换为“人工接管”
6. 用户操作
7. 释放租约
8. 恢复 Agent（或保持 paused 由用户决定）
```

**不能先给用户输入再暂停 Agent**，否则会出现控制冲突。

### 4.6 多窗口管理

```ts
export interface VisualWindowManager {
  open(sessionId: string, options?: WindowOptions): Promise<string>; // windowId
  close(windowId: string): Promise<void>; // 只 detach
  focus(windowId: string): Promise<void>;
  list(): Array<{ windowId: string; sessionId: string; title: string; state: string }>;
}
```

- 每个 VisualSession 最多一个主窗口，可有多个只读观察窗口（后续）；
- 关闭窗口：`session.state = 'detached'`，PTY/任务继续；
- 重新打开：`attachWindow(sessionId)` 从日志/终端回放恢复视图；
- 窗口切换：Electron `BrowserWindow.focus()`，不改变任务状态；
- 关闭窗口的 UI 文案必须明确“仅关闭观察窗口，后台任务继续”。

### 4.7 操作日志

```ts
export type VisualActionType =
  | 'session.start'
  | 'session.detach'
  | 'session.stop'
  | 'input.mouse'
  | 'input.key'
  | 'input.terminal'
  | 'input.lease.acquire'
  | 'input.lease.release'
  | 'takeover.start'
  | 'takeover.end'
  | 'file.read'
  | 'file.write'
  | 'editor.change'
  | 'window.focus'
  | 'error';

export interface VisualAction {
  seq: number;
  sessionId: string;
  agentId: string;
  type: VisualActionType;
  at: string;
  data: unknown;
  prevHash: string;
  hash: string; // 链式哈希，防篡改
}
```

- 鼠标记录坐标/目标窗口/按钮，不记录屏幕像素内容；
- 键盘记录键码/组合键，敏感输入（密码框）标记 `redacted`；
- 终端记录字节流/命令，不记录 API Key；
- 文件记录 path/diff hash，不写完整敏感内容；
- 日志 append-only，Dashboard 可筛选。

---

## 5. C 模式与现有架构的集成

### 5.1 不影响 P2-02/P2-05

- C 模式接口放在独立模块，不改变 Provider v2 的 `Provider` 接口；
- 不改变 Scheduler 的任务状态机；
- 不改变 Process Supervisor（P2-05）；VisualSession 复用其进程树/Job Object；
- Dashboard 先加“可视化会话”面板，不阻塞 Provider/Planner。

### 5.2 与 P2-05 的关系

P2-05 完成后，每个 VisualSession 的进程/PTY 都必须归属一个 Job Object：

```
AgentRuntime
  └─ VisualSessionManager
       ├─ ConPTY process tree → Job Object A
       ├─ GUI helper process  → Job Object B
       └─ window renderer     → Electron main
```

应用窗口关闭时，Job Object 仍保持；应用退出时统一终止/保留审计。

### 5.3 与 Scheduler 的关系

- VisualSession 不创建新任务状态，只关联 `taskId/agentId`；
- 人工接管触发 `AgentRuntime.pauseInput(agentId)`，不是暂停整个 Scheduler；
- 关闭观察窗口不触发任务取消；
- 显式停止会话 → 需要审批 → 取消对应 Agent 的当前输入，不默认取消任务。

---

## 6. 安全与权限

| 风险 | 对策 |
| --- | --- |
| 多个 Agent 抢鼠标键盘 | InputBroker 全局租约；非持有者只读 |
| 用假指针冒充独立桌面 | 禁止；C2 明确显示输入租约/只读状态 |
| 截图泄露密码 | 敏感窗口打码/暂停抓屏；画面不落库 |
| 模型注入危险 GUI 操作 | 高风险操作审批；输入动作审计 |
| 隐藏桌面黑屏 | 不把 CreateDesktop 当作并行 GUI；标注限制 |
| 窗口关闭误杀任务 | close 只 detach；stop 需二次确认 |
| 远程会话越权 | C3 使用受限账号/专用 VM；不连接生产 |

---

## 7. 分阶段实现计划（P2-V，不阻塞 P2-02/P2-05）

| ID | 任务 | 依赖 | 验收 |
| --- | --- | --- | --- |
| P2-V00 | 本文档 + 接口评审 | 无 | 架构评审通过 |
| P2-V01 | `VisualSessionManager`/`InputBroker`/窗口管理骨架 | P2-V00 | 单测状态/租约拒绝 |
| P2-V02 | ConPTY 终端会话 + Electron 多窗口 + 关闭不杀任务 | P2-V01、P2-05 | 两个 Agent 独立终端；关窗后任务继续 |
| P2-V03 | Shared Desktop 后端 + 截图 + 输入注入 + 租约 | P2-V02、P2-05 | 同一时刻仅一个 Agent 输入；人工接管暂停 |
| P2-V04 | 操作日志/脱敏/Dashboard 可视化会话面板 | P2-V03 | 鼠标/键盘/终端/文件日志可追溯 |
| P2-V05 | 隔离会话后端可行性（RDS/Hyper-V） | P2-V03 | 单 VM 真并行输入验证，或明确不可用 |
| P2-V06 | C 模式验收 | P2-V05 | 后台/终端/GUI 三档测试 |

### 7.1 与主计划并行

```
P2-02 Provider v2 ─┐
P2-05 进程监管   ─┼─→ P2-V01/V02（终端可视化）
                   └─→ P2-V03（共享桌面 GUI）
P2-06 Planner ─────→ P2-V04 Dashboard 集成
```

- P2-V00/V01 可以现在做，只写接口/状态机，不影响 P2-02/P2-05；
- P2-V02 依赖 P2-05 的 Job Object；
- P2-V03 依赖 P2-05；
- P2-V05 是研究项，不承诺 Windows 11 客户端可多会话。

---

## 8. C 模式验收测试

| ID | 测试 | 通过标准 |
| --- | --- | --- |
| V-01 | 后台任务 + 关闭观察窗口 | 窗口关闭后 Run 仍 running，测试继续 |
| V-02 | 两个 Agent 独立终端 | 两个 PTY 输出互不串流；可独立输入 |
| V-03 | 输入租约 | 同一时刻只有一个租约；第二名输入被拒绝并排队 |
| V-04 | 人工接管 | 接管前 Agent 暂停；释放后恢复；无并发输入 |
| V-05 | 不存在假指针 | 非 active desktop 不显示假鼠标；C2 标注只读 |
| V-06 | 操作日志 | 鼠标/键盘/终端/文件/窗口事件有 seq+hash |
| V-07 | 隔离后端 | 若启用 VM/RDS，两个会话独立键鼠/截图；否则明确标记未实现 |

---

## 9. 结论

1. **C 模式的默认层 = 后台多 Agent + C1 独立终端窗口**：可靠、可并行、不依赖鼠标、不抢桌面输入。
2. **C2 共享桌面 GUI**：可以做“独立窗口 + 只读观察 + 单租约输入”，但不能同时多个 Agent 用鼠标键盘；这是 Windows 单交互桌面的硬限制，不是实现偷懒。
3. **C3 真正并行 GUI**：必须独立 Windows 会话或 VM；Windows Sandbox 单实例、CreateDesktop 非活动桌面不能作为方案。
4. 本文只做接口设计，未改动 P2-02/P2-05 代码；实现排在 P2-V01 之后。
