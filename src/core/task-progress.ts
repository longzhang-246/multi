import { StateStore } from './store';
import { Task } from './types';

export type TaskStage =
  | 'requirement' | 'planning' | 'branch' | 'development' | 'review'
  | 'fix' | 'test' | 'integration' | 'acceptance' | 'completed' | 'blocked';

export interface TaskProgressView {
  taskId: string;
  stage: TaskStage;
  stageLabel: string;
  percent: number | null;
  status: 'pending' | 'running' | 'waiting' | 'reviewing' | 'testing' | 'paused' | 'blocked' | 'failed' | 'completed';
  completedSubtasks: number;
  totalSubtasks: number;
  agentProfileId?: string;
  agentName?: string;
  updatedAt: string;
}

const STAGE_LABEL: Record<TaskStage, string> = {
  requirement: '需求分析', planning: '任务规划', branch: 'Git 分支创建', development: '代码开发',
  review: '代码审查', fix: '问题修复', test: '自动测试', integration: '代码集成',
  acceptance: '最终验收', completed: '任务完成', blocked: '阻塞',
};

const STAGE_WEIGHT: Record<TaskStage, number> = {
  requirement: 5, planning: 10, branch: 15, development: 50, review: 65,
  fix: 72, test: 82, integration: 91, acceptance: 97, completed: 100, blocked: 0,
};

function stageFromTask(task: Task, events: Array<{ type: string; data?: unknown }>): TaskStage {
  if (task.status === 'Completed') return 'completed';
  if (task.status === 'Blocked' || task.status === 'Failed' || task.status === 'Cancelled') return 'blocked';
  const types = new Set(events.map((event) => event.type));
  if (types.has('test_result') || events.some((event) => /testing/i.test(event.type))) return 'test';
  if (types.has('review_recorded') || events.some((event) => /review/i.test(event.type))) return 'review';
  if (types.has('task_handoff') || types.has('handoff_created')) return 'fix';
  if (types.has('workspace_created')) return 'development';
  if (types.has('planner_started') || types.has('planning_started')) return 'planning';
  if (types.has('task_created')) return 'requirement';
  return task.status === 'Pending' || task.status === 'Ready' ? 'requirement' : 'development';
}

function statusFromTask(task: Task): TaskProgressView['status'] {
  if (task.status === 'Completed') return 'completed';
  if (task.status === 'Failed' || task.status === 'Cancelled') return 'failed';
  if (task.status === 'Blocked') return 'blocked';
  if (task.manualPaused) return 'paused';
  if (task.status === 'Review') return 'reviewing';
  if (task.status === 'Running') return 'running';
  if (task.status === 'Ready') return 'waiting';
  return 'pending';
}

export function taskProgress(store: StateStore, taskId: string): TaskProgressView {
  const task = store.getTask(taskId);
  if (!task) throw new Error('任务不存在');
  const taskIds = new Set<string>([task.id]);
  let cursor: Task | undefined = task;
  while (cursor?.parentTaskId) {
    taskIds.add(cursor.parentTaskId);
    cursor = store.getTask(cursor.parentTaskId);
  }
  const children = store.state.tasks.filter((candidate) => candidate.parentTaskId && taskIds.has(candidate.parentTaskId));
  const completedSubtasks = children.filter((child) => child.status === 'Completed').length;
  const totalSubtasks = children.length;
  const events = store.readEvents(0, 5000).filter((event) => event.taskId && taskIds.has(event.taskId));
  const stage = stageFromTask(task, events.map((event) => ({ type: event.type, data: event.data })));
  let percent: number | null = STAGE_WEIGHT[stage];
  if (task.status === 'Completed') percent = 100;
  if (task.status === 'Pending' && !events.some((event) => event.type !== 'task_created')) percent = 0;
  if (task.status === 'Failed' || task.status === 'Cancelled') percent = null;
  if (task.status === 'Blocked') percent = null;
  if (stage === 'development' && totalSubtasks > 0) {
    const childRatio = completedSubtasks / totalSubtasks;
    percent = Number((STAGE_WEIGHT.branch + (STAGE_WEIGHT.development - STAGE_WEIGHT.branch) * childRatio).toFixed(1));
  }
  return {
    taskId: task.id,
    stage,
    stageLabel: STAGE_LABEL[stage],
    percent: percent === null ? null : Math.max(0, Math.min(100, percent)),
    status: statusFromTask(task),
    completedSubtasks,
    totalSubtasks,
    agentProfileId: task.agentProfileId,
    agentName: task.agentName,
    updatedAt: task.updatedAt,
  };
}

export function projectProgress(store: StateStore, projectId: string): {
  total: number; completed: number; running: number; blocked: number; percent: number | null;
  tasks: TaskProgressView[];
} {
  const tasks = store.listTasks(projectId).map((task) => taskProgress(store, task.id));
  const total = tasks.length;
  const completed = tasks.filter((task) => task.status === 'completed').length;
  const numeric = tasks.map((task) => task.percent).filter((value): value is number => typeof value === 'number');
  return {
    total,
    completed,
    running: tasks.filter((task) => ['running', 'reviewing', 'testing'].includes(task.status)).length,
    blocked: tasks.filter((task) => task.status === 'blocked' || task.status === 'failed').length,
    percent: total === 0 ? 0 : (numeric.length === total ? Number((numeric.reduce((sum, value) => sum + value, 0) / total).toFixed(1)) : null),
    tasks,
  };
}
