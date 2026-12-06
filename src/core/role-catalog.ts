/**
 * Single source of truth for the release job catalog. `executionRole` is the
 * legacy orchestration role used for permission caps; the other fields are the
 * user-facing role and the settings-center permissions.
 */
export interface RoleCatalogEntry {
  id: string;
  label: string;
  executionRole: 'planner' | 'worker' | 'fixer' | 'tester' | 'reviewer' | 'integrator';
  examDimensions: string[];
  minimum: number;
  permissions: string[];
}

export const ROLE_CATALOG: readonly RoleCatalogEntry[] = Object.freeze([
  { id: 'commander', label: '总指挥', executionRole: 'planner', examDimensions: ['requirements', 'architecture', 'task_split', 'collaboration', 'long_task'], minimum: 60, permissions: ['project.read', 'file.read'] },
  { id: 'architect', label: '架构师', executionRole: 'planner', examDimensions: ['requirements', 'architecture', 'task_split'], minimum: 65, permissions: ['project.read', 'file.read'] },
  { id: 'project_manager', label: '项目管理人员', executionRole: 'planner', examDimensions: ['requirements', 'task_split', 'collaboration'], minimum: 55, permissions: ['project.read', 'file.read'] },
  { id: 'planner', label: '规划工程师', executionRole: 'planner', examDimensions: ['requirements', 'task_split'], minimum: 60, permissions: ['project.read', 'file.read'] },
  { id: 'lead_developer', label: '主力开发工程师', executionRole: 'worker', examDimensions: ['development', 'bug_fix', 'testing'], minimum: 65, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal'] },
  { id: 'senior_developer', label: '高级开发工程师', executionRole: 'worker', examDimensions: ['development', 'bug_fix', 'testing'], minimum: 60, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal'] },
  { id: 'developer', label: '开发工程师', executionRole: 'worker', examDimensions: ['development', 'testing'], minimum: 55, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal'] },
  { id: 'worker', label: '开发工程师', executionRole: 'worker', examDimensions: ['development', 'testing'], minimum: 55, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal'] },
  { id: 'assistant_developer', label: '辅助开发工程师', executionRole: 'worker', examDimensions: ['development', 'testing'], minimum: 45, permissions: ['project.read', 'file.read', 'file.write'] },
  { id: 'bug_fixer', label: 'BUG 修复工程师', executionRole: 'fixer', examDimensions: ['bug_fix', 'testing'], minimum: 60, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal'] },
  { id: 'fixer', label: '修复工程师', executionRole: 'fixer', examDimensions: ['bug_fix', 'testing'], minimum: 60, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal'] },
  { id: 'tester', label: '测试工程师', executionRole: 'tester', examDimensions: ['testing', 'independent_review'], minimum: 60, permissions: ['project.read', 'file.read', 'terminal'] },
  { id: 'reviewer', label: '独立审查员', executionRole: 'reviewer', examDimensions: ['testing', 'independent_review', 'requirements'], minimum: 65, permissions: ['project.read', 'file.read', 'terminal'] },
  { id: 'integrator', label: '集成工程师', executionRole: 'integrator', examDimensions: ['testing', 'collaboration'], minimum: 60, permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'] },
  { id: 'ui_designer', label: 'UI 设计师', executionRole: 'worker', examDimensions: ['documentation', 'collaboration', 'development'], minimum: 55, permissions: ['project.read', 'file.read', 'file.write'] },
  { id: 'documentation', label: '文档工程师', executionRole: 'worker', examDimensions: ['documentation', 'collaboration'], minimum: 55, permissions: ['project.read', 'file.read', 'file.write'] },
  { id: 'docs', label: '文档工程师', executionRole: 'worker', examDimensions: ['documentation', 'collaboration'], minimum: 55, permissions: ['project.read', 'file.read', 'file.write'] },
  { id: 'librarian', label: '资料管理员', executionRole: 'reviewer', examDimensions: ['documentation', 'long_task'], minimum: 45, permissions: ['project.read', 'file.read'] },
  { id: 'clerk', label: '文员', executionRole: 'reviewer', examDimensions: ['documentation', 'collaboration'], minimum: 45, permissions: ['project.read', 'file.read'] },
  { id: 'analyst', label: '分析师', executionRole: 'reviewer', examDimensions: ['requirements', 'documentation'], minimum: 55, permissions: ['project.read', 'file.read'] },
]);

export const ROLE_IDS = Object.freeze(ROLE_CATALOG.map((role) => role.id));
export function roleDefinition(id: string): RoleCatalogEntry | undefined {
  return ROLE_CATALOG.find((role) => role.id === id);
}
