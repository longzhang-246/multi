import { TaskStatus } from './types';

export const TASK_STATUSES: TaskStatus[] = [
  'Pending',
  'Ready',
  'Running',
  'Blocked',
  'Retrying',
  'Review',
  'Completed',
  'Failed',
  'Cancelled',
];

export const TERMINAL_STATUSES: TaskStatus[] = ['Completed', 'Failed', 'Cancelled'];

const TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  Pending: ['Ready', 'Blocked', 'Cancelled'],
  Ready: ['Running', 'Blocked', 'Cancelled'],
  Running: ['Review', 'Retrying', 'Failed', 'Blocked', 'Cancelled', 'Ready'],
  Retrying: ['Ready', 'Failed', 'Cancelled'],
  Blocked: ['Ready', 'Completed', 'Failed', 'Cancelled'],
  Review: ['Completed', 'Retrying', 'Failed', 'Cancelled'],
  Completed: ['Blocked'],
  Failed: [],
  Cancelled: [],
};

export class InvalidTransitionError extends Error {
  constructor(
    public readonly from: TaskStatus,
    public readonly to: TaskStatus,
  ) {
    super(`非法任务状态转换: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function allowedTransitions(from: TaskStatus): TaskStatus[] {
  return [...TRANSITIONS[from]];
}

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

export function isTerminal(status: TaskStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
