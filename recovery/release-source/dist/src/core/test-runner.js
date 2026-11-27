"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyChangedFiles = verifyChangedFiles;
exports.runAcceptance = runAcceptance;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = require("node:crypto");
const exec_1 = require("./exec");
const store_1 = require("./store");
const security_1 = require("./security");
/** 检查 Agent 是否修改了未声明文件/验收测试。 */
function verifyChangedFiles(workspace, workspaces, allowTestEdits = false) {
    const changedRaw = workspaces.changedFiles(workspace.path);
    const changed = changedRaw.map((file) => file.replace(/\\/g, '/'));
    const allowed = new Set(workspace.fileClaims.map(security_1.normalizeClaimPath));
    const violations = [];
    for (const file of changed) {
        if (file.startsWith('.git/'))
            continue;
        if (!allowed.has(file))
            violations.push(`未声明文件: ${file}`);
        if (!allowTestEdits && /(^|\/)tests?\//i.test(file)) {
            violations.push(`验收测试被修改: ${file}`);
        }
    }
    return { changedFiles: changed, violation: violations.length ? violations.join('; ') : undefined };
}
async function runAcceptance(taskId, workspace, runId, store, workspaces, artifactDir, signal, taskAcceptance) {
    node_fs_1.default.mkdirSync(artifactDir, { recursive: true });
    const stamp = Date.now();
    const stdoutPath = node_path_1.default.join(artifactDir, `test-${stamp}.stdout.log`);
    const stderrPath = node_path_1.default.join(artifactDir, `test-${stamp}.stderr.log`);
    const processResult = await (0, exec_1.runProcess)({ file: taskAcceptance.file, args: taskAcceptance.args, display: taskAcceptance.display }, {
        cwd: workspace.path,
        projectAcceptance: true,
        timeoutMs: taskAcceptance.timeoutMs ?? 120000,
        signal,
        maxOutputBytes: 2 * 1024 * 1024,
    });
    node_fs_1.default.writeFileSync(stdoutPath, processResult.stdout, 'utf8');
    node_fs_1.default.writeFileSync(stderrPath, processResult.stderr, 'utf8');
    const missing = (taskAcceptance.expectedFiles || []).filter((file) => {
        try {
            const stat = node_fs_1.default.lstatSync(node_path_1.default.join(workspace.path, (0, security_1.normalizeClaimPath)(file)));
            return !stat.isFile() || stat.size === 0;
        }
        catch {
            return true;
        }
    });
    const passed = processResult.exitCode === 0 && !processResult.timedOut && missing.length === 0;
    const digest = (0, node_crypto_1.createHash)('sha256')
        .update(processResult.stdout)
        .update(processResult.stderr)
        .digest('hex');
    const result = {
        id: (0, store_1.newId)('tr'),
        taskId,
        runId,
        command: `${taskAcceptance.display} (${taskAcceptance.file} ${taskAcceptance.args.join(' ')})`,
        cwd: workspace.path,
        exitCode: processResult.exitCode,
        passed,
        durationMs: processResult.durationMs,
        stdoutPath,
        stderrPath,
        outputDigest: digest,
        createdAt: (0, store_1.nowIso)(),
    };
    store.addTestResult(result);
    const changed = verifyChangedFiles(workspace, workspaces, taskAcceptance.allowTestEdits === true);
    return {
        result,
        changedFiles: changed.changedFiles,
        violation: missing.length ? `缺少有效交付文件（缺失、为空或并非普通文件）: ${missing.join(', ')}` : changed.violation,
    };
}
