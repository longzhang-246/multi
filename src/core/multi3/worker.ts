import { AgentRuntime, RuntimeExecutor, RuntimeRequest, RuntimeResult } from './runtime';
import { TaskScheduler } from './tasks';

export class WorkerEngine {
  constructor(private readonly scheduler: TaskScheduler, private readonly executor: RuntimeExecutor) {}

  async runOnce(taskId: string, owner: string, idempotencyKey: string, runtime: AgentRuntime, request: RuntimeRequest): Promise<RuntimeResult> {
    const claim = this.scheduler.claim(taskId, owner, idempotencyKey);
    let result: RuntimeResult;
    try {
      result = await this.executor.execute(claim.runId, runtime, request);
    } catch (error) {
      this.scheduler.fail(taskId, claim.runId, claim.fencingToken, (error as Error).message);
      throw error;
    }
    this.scheduler.complete(taskId, claim.runId, claim.fencingToken, { runtime: runtime.id, result: result.text, usage: result.usage });
    return result;
  }
}
