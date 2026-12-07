import path from 'node:path';
import { LocalRunner, type LocalChat } from './local-runner';
import { AgentRegistry, AssignmentService } from './agents';
import { ApprovalCenter } from './approvals';
import { AuditLog } from './audit';
import { openMulti3Db } from './db';
import { DeliveryService } from './delivery';
import { FileGuard } from './files';
import { ExamService, ProgressService, SelfCheckService } from './governance';
import { PlanService } from './plans';
import { RequirementsService } from './requirements';
import { AgentPanelService, DefectService } from './operations';
import { PreviewService } from './preview';
import { ProjectService } from './projects';
import { ChatService } from './chat';
import { RuntimeSettingsService } from './settings3';
import { TraceService } from './trace';
import { StateConsistencyService } from './state-consistency';
import { StartupRecoveryService } from './recovery';
import { FileReservationService } from './reservations';
import { ReviewService, TaskScheduler } from './tasks';
import { RoadmapService } from './roadmap';
import { ExecutionNodeRegistry } from './execution-nodes';
import { WorkerDispatchAuthorization } from './worker-dispatch-authorization';
import { WorkerTaskQueue } from './worker-task-queue';
import { WorkerExitReceipts } from './worker-exit-receipts';
import { WorkerEnvironmentReports } from './worker-environment-reports';

export interface Multi3Context {
  db: any;
  executionNodes: ExecutionNodeRegistry;
  workerDispatch: WorkerDispatchAuthorization;
  workerTasks: WorkerTaskQueue;
  workerExitReceipts: WorkerExitReceipts;
  workerEnvironmentReports: WorkerEnvironmentReports;
  audit: AuditLog;
  plans: PlanService;
  agents: AgentRegistry;
  assignments: AssignmentService;
  exams: ExamService;
  scheduler: TaskScheduler;
  localRunner: LocalRunner | null;
  reviews: ReviewService;
  delivery: DeliveryService;
  approvals: ApprovalCenter;
  roadmap: RoadmapService;
  requirements: RequirementsService;
  defects: DefectService;
  panel: AgentPanelService;
  preview: PreviewService;
  projects: ProjectService;
  chat: ChatService;
  settings3: RuntimeSettingsService;
  trace: TraceService;
  stateConsistency: StateConsistencyService;
  progress: ProgressService;
  reservations: FileReservationService;
  recovery: StartupRecoveryService;
  selfcheck: SelfCheckService;
  files: FileGuard;
}

export function createMulti3Context(dbPath: string, anchorPath = path.join(path.dirname(dbPath), 'audit.anchor.json'), options: { chat?: LocalChat } = {}): Multi3Context {
  const db = openMulti3Db(dbPath);
  const audit = new AuditLog(db, anchorPath);
  if ((db.prepare('SELECT COUNT(*) AS n FROM audit_events').get() as any).n === 0) {
    audit.append({ correlationId: 'startup', actorType: 'SYSTEM', action: 'SYSTEM_BOOT', targetType: 'SYSTEM', targetId: 'multi3', result: 'OK' });
  }
  const auditState = audit.verify();
  if (!auditState.ok) throw new Error('AUDIT_INTEGRITY:' + auditState.reason);
  // STALE_RUNNING_RESET：进程被杀后任务会卡在 RUNNING，启动时复位，避免"永远在跑"
  try {
    const stale = db.prepare("UPDATE plan_tasks SET status='READY' WHERE status='RUNNING'").run();
    if (stale && stale.changes) audit.append({ correlationId: 'startup', actorType: 'SYSTEM', action: 'STALE_TASKS_RESET', targetType: 'SYSTEM', targetId: 'multi3', result: 'OK' });
  } catch { /* ignore */ }
  const plans = new PlanService(db, audit);
  const approvals = new ApprovalCenter(db, audit);
  const requirements = new RequirementsService(db, audit, approvals);
  const agents = new AgentRegistry(db, audit);
  const scheduler = new TaskScheduler(db, audit);
  const reservations = new FileReservationService(db, audit);
  const selfcheck = new SelfCheckService(db, audit, scheduler);
  const executionNodes = new ExecutionNodeRegistry(db, approvals, audit);
  return {
    db, audit, plans, agents,
    executionNodes,
    workerDispatch: new WorkerDispatchAuthorization({ db, audit, approvals, executionNodes }),
    workerTasks: new WorkerTaskQueue({ db, audit, approvals, executionNodes }),
    workerExitReceipts: new WorkerExitReceipts({db,audit,approvals}),
    workerEnvironmentReports: new WorkerEnvironmentReports({db,audit,executionNodes}),
    assignments: new AssignmentService(db, agents, audit),
    exams: new ExamService(db, audit),
    scheduler,
    localRunner: options.chat ? new LocalRunner(db, audit, options.chat, { plans }) : null,
    reviews: new ReviewService(db, audit),
    delivery: new DeliveryService(db, audit, approvals),
    approvals,
    roadmap: new RoadmapService(db),
    requirements,
    defects: new DefectService(db, audit),
    panel: new AgentPanelService(db),
    preview: new PreviewService(db),
    projects: new ProjectService(db, audit),
    chat: new ChatService(db, audit),
    settings3: new RuntimeSettingsService(db),
    trace: new TraceService(db),
    stateConsistency: new StateConsistencyService(db),
    progress: new ProgressService(db),
    reservations,
    recovery: new StartupRecoveryService(db, audit, scheduler, reservations),
    selfcheck,
    files: new FileGuard(agents),
  };
}
