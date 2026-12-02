import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

export class GitWorktreeService {
  create(repo: string, baseRef: string, taskId: string, targetDir: string): { branch: string; worktree: string } {
    if (!fs.existsSync(path.join(repo, '.git'))) throw new Error('NOT_A_GIT_REPOSITORY');
    if (fs.existsSync(targetDir)) throw new Error('WORKTREE_TARGET_EXISTS');
    const branch = `m3/${taskId.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
    const existing = git(repo, ['branch', '--list', branch]);
    if (existing) throw new Error(`BRANCH_EXISTS:${branch}`);
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    git(repo, ['worktree', 'add', '-b', branch, targetDir, baseRef]);
    return { branch, worktree: targetDir };
  }

  writeAndCommit(worktree: string, files: Record<string, string>, message: string): string {
    if (!message.trim()) throw new Error('COMMIT_MESSAGE_REQUIRED');
    for (const [relative, content] of Object.entries(files)) {
      if (path.isAbsolute(relative) || relative.includes('..')) throw new Error(`UNSAFE_PATH:${relative}`);
      const full = path.resolve(worktree, relative);
      if (!full.startsWith(path.resolve(worktree) + path.sep)) throw new Error(`PATH_ESCAPE:${relative}`);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
    git(worktree, ['add', '--all']);
    git(worktree, ['-c', 'user.name=Multi3', '-c', 'user.email=multi3@local', 'commit', '-m', message]);
    return git(worktree, ['rev-parse', 'HEAD']);
  }

  diff(worktree: string, baseRef: string): Array<{ status: string; path: string }> {
    const output = git(worktree, ['diff', '--name-status', `${baseRef}...HEAD`]);
    return output.split(/\r?\n/).filter(Boolean).map(line => {
      const [status, ...rest] = line.split('\t');
      return { status, path: rest.join('\t') };
    });
  }

  remove(repo: string, worktree: string): void {
    git(repo, ['worktree', 'remove', '--force', worktree]);
  }
}
