import { DevelopmentPlan, RepoScan } from '../planner';
import { ProviderKind, ReviewFinding, Task } from '../types';

/** 总指挥与执行模型解耦的统一接口。 */
export interface Commander {
  provider: ProviderKind;
  model: string;
  plan(input: {
    project: { id: string; rootPath: string };
    goal: string;
    scan: RepoScan;
  }): Promise<DevelopmentPlan>;
  review(input: {
    task: Task;
    diff: string;
    testPassed: boolean;
    workspacePath?: string;
  }): Promise<{ approved: boolean; issues: string[]; findings?: ReviewFinding[] }>;
}
