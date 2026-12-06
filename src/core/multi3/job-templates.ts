export type JobTemplateId = 'node-build' | 'npm-test' | 'node-run' | 'pyinstaller-exe';

export interface JobTemplate {
  id: JobTemplateId;
  label: string;
  executable: string;
  args: string[];
  allowedPaths: string[];
  timeoutMs: number;
  network: 'deny' | 'approved-only';
}

/**
 * Templates are deliberately small and tool-fixed. Project-specific paths are
 * supplied by the caller, but the executable/args are never free-form when a
 * template is used.
 */
export const JOB_TEMPLATES: Readonly<Record<JobTemplateId, JobTemplate>> = Object.freeze({
  'node-build': {
    id: 'node-build', label: 'Node 构建', executable: 'npm.cmd', args: ['run', 'build'],
    allowedPaths: ['dist', 'build', 'out'], timeoutMs: 300_000, network: 'deny',
  },
  'npm-test': {
    id: 'npm-test', label: 'Node 测试', executable: 'npm.cmd', args: ['test'],
    allowedPaths: ['coverage', 'test-results', 'dist'], timeoutMs: 300_000, network: 'deny',
  },
  'node-run': {
    id: 'node-run', label: 'Node 运行', executable: 'node.exe', args: ['dist/index.js'],
    allowedPaths: ['dist'], timeoutMs: 120_000, network: 'deny',
  },
  'pyinstaller-exe': {
    id: 'pyinstaller-exe', label: 'Python EXE 构建', executable: 'pyinstaller.exe',
    args: ['--noconfirm', '--clean', '--onefile', '--specpath', 'build', 'src/main.py'],
    allowedPaths: ['dist', 'build', 'src'], timeoutMs: 600_000, network: 'deny',
  },
});

export function resolveJobTemplate(id: string, overrides: { allowedPaths?: string[]; timeoutMs?: number } = {}): JobTemplate {
  if (!Object.hasOwn(JOB_TEMPLATES, id)) throw new Error('WORKER_JOB_TEMPLATE_UNKNOWN');
  const template = JOB_TEMPLATES[id as JobTemplateId];
  return {
    ...template,
    args: [...template.args],
    allowedPaths: overrides.allowedPaths?.length ? [...overrides.allowedPaths] : [...template.allowedPaths],
    timeoutMs: overrides.timeoutMs && overrides.timeoutMs >= 100 ? overrides.timeoutMs : template.timeoutMs,
  };
}
