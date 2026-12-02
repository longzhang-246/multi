import fs from 'node:fs';
import path from 'node:path';

export interface QualityFinding {
  file: string;
  line: number;
  rule: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  snippet: string;
}

export class StaticQualityScanner {
  scan(root: string, maxFiles = 500): QualityFinding[] {
    const rootReal = fs.realpathSync(root);
    const findings: QualityFinding[] = [];
    let visited = 0;
    const walk = (dir: string): void => {
      if (visited >= maxFiles) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (visited >= maxFiles) return;
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'runs') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!/\.(ts|tsx|js|jsx|json|html|css|md|py|cjs|mjs)$/i.test(entry.name)) continue;
        visited++;
        const text = fs.readFileSync(full, 'utf8');
        for (const [index, line] of text.split(/\r?\n/).entries()) {
          if (/\beval\s*\(/.test(line)) findings.push({ file: path.relative(rootReal, full).replaceAll('\\', '/'), line: index + 1, rule: 'dynamic-eval', severity: 'Critical', snippet: line.trim().slice(0, 200) });
          if (/(api[_-]?key|secret|token)\s*[:=]\s*['"][^'"]{12,}['"]/i.test(line)) findings.push({ file: path.relative(rootReal, full).replaceAll('\\', '/'), line: index + 1, rule: 'hardcoded-secret', severity: 'High', snippet: line.trim().slice(0, 200) });
          if (/\b(TODO|FIXME)\b/.test(line)) findings.push({ file: path.relative(rootReal, full).replaceAll('\\', '/'), line: index + 1, rule: 'todo', severity: 'Low', snippet: line.trim().slice(0, 200) });
          if (/\bconsole\.log\s*\(/.test(line)) findings.push({ file: path.relative(rootReal, full).replaceAll('\\', '/'), line: index + 1, rule: 'console-log', severity: 'Low', snippet: line.trim().slice(0, 200) });
        }
      }
    };
    walk(rootReal);
    return findings;
  }
}
