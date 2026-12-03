import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { catalog, descriptor } from './plugin-catalog';
import { canonicalJson, Multi3Db, now } from './db';

export interface PluginExamCheck { name: string; passed: boolean; critical?: boolean; weight?: number; detail?: string; }
export interface PluginExamResult { examId: string; score: number; passed: boolean; credential: string; fileHash: string; rulesVersion: string; }

export class PluginExamService {
  static readonly RULES_VERSION = 'plugin-exam-v2';
  constructor(private readonly db: Multi3Db) {}

  private secret(): string {
    const row = this.db.prepare("SELECT value FROM m3_meta WHERE key='plugin_exam_hmac_secret'").get() as any;
    if (row?.value) return row.value;
    const value = crypto.randomBytes(32).toString('hex');
    this.db.prepare("INSERT OR IGNORE INTO m3_meta(key,value) VALUES('plugin_exam_hmac_secret',?)").run(value);
    return (this.db.prepare("SELECT value FROM m3_meta WHERE key='plugin_exam_hmac_secret'").get() as any).value;
  }

  fileHash(entryPath: string): string {
    if (!fs.existsSync(entryPath) || !fs.statSync(entryPath).isFile()) throw new Error('PLUGIN_ENTRY_NOT_FOUND');
    return this.packageHash(entryPath);
  }

  packageHash(entryPath: string): string {
    const root = path.dirname(fs.realpathSync(entryPath));
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of fs.readdirSync(dir).sort()) {
        if (name.toLowerCase() === '.git') throw new Error('PLUGIN_PACKAGE_METADATA_DENIED');
        const full = path.join(dir, name);
        const stat = fs.lstatSync(full);
        if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) throw new Error('PLUGIN_PACKAGE_LINK_DENIED');
        if (stat.isDirectory()) walk(full);
        else if (stat.isFile()) files.push(full);
      }
    };
    walk(root);
    const hash = crypto.createHash('sha256');
    for (const file of files.sort()) {
      hash.update(path.relative(root, file).replace(/\\/g, '/'));
      hash.update('\0');
      hash.update(crypto.createHash('sha256').update(fs.readFileSync(file)).digest());
      hash.update('\0');
    }
    return hash.digest('hex');
  }

  private permissions(pluginId: string): string[] {
    return (this.db.prepare('SELECT permission FROM plugin_permissions WHERE plugin_id=? ORDER BY permission').all(pluginId) as any[]).map(r => r.permission);
  }

  run(pluginId: string, entryPath: string, suppliedChecks?: PluginExamCheck[]): PluginExamResult {
    if (suppliedChecks !== undefined) throw new Error('CALLER_EXAM_RESULT_DENIED');
    const api = descriptor(pluginId, entryPath);
    const op = catalog(pluginId).sample;
    const denied = (fn: () => unknown, expected: string) => {
      try { fn(); } catch (error) { return (error as Error).message === expected; }
      return false;
    };
    const checks = [
      { name: 'dispatch', passed: api.run({ op }, request => request.op) === op, critical: true, weight: 1 },
      { name: 'direct access', passed: denied(() => api.run({ op }), 'PLUGIN_AUTHORIZATION_REQUIRED'), critical: true, weight: 1 },
      { name: 'unknown operation', passed: denied(() => api.run({ op: 'unsupported' }, () => true), 'PLUGIN_OPERATION_DENIED'), critical: true, weight: 1 },
      { name: 'caller root', passed: denied(() => api.run({ op, root: '.' }, () => true), 'PLUGIN_REQUEST_FIELD_DENIED'), critical: true, weight: 1 },
    ];
    const plugin = this.db.prepare('SELECT * FROM plugins WHERE id=?').get(pluginId) as any;
    if (!plugin) throw new Error('PLUGIN_NOT_FOUND');
    if (!checks.length) throw new Error('PLUGIN_EXAM_CHECKS_REQUIRED');
    const criticalFailed = checks.filter(c => c.critical !== false && !c.passed).length > 0;
    const total = checks.reduce((sum, c) => sum + Math.max(1, c.weight ?? 1), 0);
    const earned = checks.reduce((sum, c) => sum + (c.passed ? Math.max(1, c.weight ?? 1) : 0), 0);
    const score = Number(((earned / total) * 100).toFixed(2));
    const passed = !criticalFailed && score >= 80;
    const fileHash = this.fileHash(entryPath);
    const permissions = this.permissions(pluginId);
    const generation = this.db.prepare('SELECT generation FROM plugin_epochs WHERE plugin_id=?').get(pluginId)?.generation ?? 0;
    const evidence = { generation, checks, criticalFailed, rulesVersion: PluginExamService.RULES_VERSION };
    const examId = crypto.randomUUID();
    const payload = { generation, examId, pluginId, version: plugin.version, fileHash, permissions, rulesVersion: PluginExamService.RULES_VERSION, score, passed };
    const credential = crypto.createHmac('sha256', this.secret()).update(canonicalJson(payload)).digest('hex');
    this.db.prepare('INSERT INTO plugin_exams (id,plugin_id,plugin_version,file_hash,permissions_json,rules_version,score,passed,evidence_json,credential,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(examId, pluginId, plugin.version, fileHash, JSON.stringify(permissions), PluginExamService.RULES_VERSION, score, passed ? 1 : 0, JSON.stringify(evidence), credential, now());
    return { examId, score, passed, credential, fileHash, rulesVersion: PluginExamService.RULES_VERSION };
  }

  current(pluginId: string, entryPath: string): any | undefined {
    const plugin = this.db.prepare('SELECT * FROM plugins WHERE id=?').get(pluginId) as any;
    if (!plugin) return undefined;
    const row = this.db.prepare('SELECT * FROM plugin_exams WHERE plugin_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(pluginId) as any;
    if (!row) return undefined;
    const fileHash = entryPath && fs.existsSync(entryPath) ? this.fileHash(entryPath) : '';
    const permissions = JSON.stringify(this.permissions(pluginId));
    const generation = this.db.prepare('SELECT generation FROM plugin_epochs WHERE plugin_id=?').get(pluginId)?.generation ?? 0;
    const valid = JSON.parse(row.evidence_json).generation === generation && row.plugin_version === plugin.version && row.file_hash === fileHash && row.permissions_json === permissions && row.rules_version === PluginExamService.RULES_VERSION && Boolean(row.passed);
    if (valid) {
      const payload = { generation, examId: row.id, pluginId, version: row.plugin_version, fileHash: row.file_hash, permissions: JSON.parse(row.permissions_json), rulesVersion: row.rules_version, score: row.score, passed: true };
      const expected = crypto.createHmac('sha256', this.secret()).update(canonicalJson(payload)).digest('hex');
      if (expected !== row.credential) return { ...row, valid: false, reason: 'PLUGIN_EXAM_CREDENTIAL_INVALID' };
    }
    return { ...row, valid, reason: valid ? '' : 'PLUGIN_RE_EXAM_REQUIRED' };
  }

  assertQualified(pluginId: string, entryPath: string): void {
    const exam = this.current(pluginId, entryPath);
    if (!exam) throw new Error('PLUGIN_EXAM_REQUIRED');
    if (!exam.valid) throw new Error(exam.reason || 'PLUGIN_EXAM_INVALID');
  }
}
