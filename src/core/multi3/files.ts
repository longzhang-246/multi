import fs from 'node:fs';
import path from 'node:path';
import { AgentRegistry } from './agents';

export class FileGuard {
  constructor(private readonly agents: AgentRegistry) {}

  normalize(root: string, candidate: string): string {
    if (path.isAbsolute(candidate) || candidate.includes('\0')) throw new Error('ABSOLUTE_OR_INVALID_PATH');
    const rootReal = fs.realpathSync(root);
    const full = path.resolve(rootReal, candidate);
    if (!(full === rootReal || full.startsWith(rootReal + path.sep))) throw new Error('PATH_ESCAPE');
    let probe = full;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) throw new Error('PATH_ESCAPE');
      probe = parent;
    }
    const realProbe = fs.realpathSync(probe);
    if (!(realProbe === rootReal || realProbe.startsWith(rootReal + path.sep))) throw new Error('REPARSE_ESCAPE');
    return full;
  }

  assertRead(root: string, candidate: string, agentId: string): string {
    this.agents.assertPermission(agentId, 'file.read');
    return this.normalize(root, candidate);
  }

  assertWrite(root: string, candidate: string, agentId: string): string {
    this.agents.assertPermission(agentId, 'file.write');
    return this.normalize(root, candidate);
  }
}
