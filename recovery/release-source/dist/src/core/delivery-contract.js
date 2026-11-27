'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { normalizeClaimPath, resolveInside, buildSafeEnv } = require('./security');

function requestsWindowsExe(goal) {
    return /(?:交付|打包|输出|生成|提供|产物|双击|单文件|可执行|安装包)[^。\r\n]{0,36}\bexe\b|\bexe\b[^。\r\n]{0,20}(?:双击|交付|启动|打包|安装包)/i.test(String(goal || ''));
}

function exeClaims(task) {
    return (task.fileClaims || []).filter(file => /\.exe$/i.test(file)).map(normalizeClaimPath);
}

function requiredExePaths(goal, tasks, previous = []) {
    const claims = [...new Set(tasks.flatMap(exeClaims))];
    if (!requestsWindowsExe(goal) && !previous.length && !claims.length) return [];
    if (!claims.length && !previous.length)
        throw new Error('需求要求交付 Windows EXE。请在正式方案中保留打包任务，并为该任务声明实际的 .exe 相对路径，例如 dist/桌面时钟.exe。');
    return previous.length ? [...new Set(previous.map(normalizeClaimPath))] : claims;
}

function verifyPortableExecutable(root, relative) {
    const file = resolveInside(root, relative);
    let fd;
    try {
        fd = fs.openSync(file, 'r');
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size < 90) throw new Error('文件为空或太短');
        const dos = Buffer.alloc(64);
        if (fs.readSync(fd, dos, 0, dos.length, 0) !== dos.length || dos.toString('ascii', 0, 2) !== 'MZ') throw new Error('缺少 MZ 文件头');
        const offset = dos.readUInt32LE(60);
        const pe = Buffer.alloc(26);
        if (offset < 64 || offset + pe.length > stat.size || fs.readSync(fd, pe, 0, pe.length, offset) !== pe.length ||
            pe.readUInt32LE(0) !== 0x4550 || pe.readUInt16LE(6) === 0 ||
            (pe.readUInt16LE(22) & 0x2000) !== 0 || (pe.readUInt16LE(22) & 2) === 0 ||
            ![0x10b, 0x20b].includes(pe.readUInt16LE(24))) throw new Error('不是可执行的 Windows PE 程序');
        return file;
    }
    catch (error) {
        throw new Error('EXE 交付验收失败：' + relative + '，' + (error.code === 'ENOENT' ? '找不到文件' : error.message));
    }
    finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

function checkDesktopStartup(root, relative) {
    const file = verifyPortableExecutable(root, relative);
    if (process.platform !== 'win32') throw new Error('桌面 EXE 启动验收需要 Windows 环境');
    const script = [
        "$ErrorActionPreference='Stop'",
        "$p=$null",
        "$windowOwner=$null",
        "try {",
        "$p=Start-Process -FilePath $env:MDC_EXE_SMOKE_PATH -WorkingDirectory ([IO.Path]::GetDirectoryName($env:MDC_EXE_SMOKE_PATH)) -PassThru",
        "$deadline=(Get-Date).AddSeconds(10)",
        "while((Get-Date) -lt $deadline){",
        "  Start-Sleep -Milliseconds 250",
        "  $p.Refresh()",
        "  if($p.HasExited){throw 'EXE exited before showing a main window'}",
        "  if($p.MainWindowHandle -ne [IntPtr]::Zero){$windowOwner=$p; exit 0}",
        "  $children=Get-CimInstance Win32_Process -Filter ('ParentProcessId='+$p.Id) -ErrorAction SilentlyContinue",
        "  foreach($child in $children){",
        "    if($child.ExecutablePath -ine $env:MDC_EXE_SMOKE_PATH){continue}",
        "    $candidate=Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue",
        "    if($candidate -and !$candidate.HasExited -and $candidate.MainWindowHandle -ne [IntPtr]::Zero){$windowOwner=$candidate; exit 0}",
        "  }",
        "}",
        "throw 'EXE did not show a main window within 10 seconds'",
        "} finally {",
        "  if($windowOwner -and !$windowOwner.HasExited){$null=$windowOwner.CloseMainWindow(); if(!$windowOwner.WaitForExit(1500)){Stop-Process -Id $windowOwner.Id -ErrorAction SilentlyContinue}}",
        "  if($p -and !$p.HasExited -and !$p.WaitForExit(2000)){Stop-Process -Id $p.Id -ErrorAction SilentlyContinue}",
        "}",
    ].join('\n');
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const result = spawnSync(shell, ['-NoProfile','-NonInteractive','-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
        env: { ...buildSafeEnv(), MDC_EXE_SMOKE_PATH: file }, cwd: path.dirname(file), windowsHide: true,
        timeout: 16000, encoding: 'utf8', maxBuffer: 64 * 1024,
    });
    if (result.status !== 0) throw new Error('EXE 启动验收失败：' + relative + '，' + (result.error?.message || result.stderr || '未出现主窗口').trim().slice(0, 300));
}

function verifyExeDelivery(root, plan, launch) {
    for (const relative of plan.requiredExePaths || []) {
        if (launch && /双击|桌面|窗口/.test(plan.goal || '')) checkDesktopStartup(root, relative);
        else verifyPortableExecutable(root, relative);
    }
}


function requiredArtifactPaths(tasks, declared, root) {
    const claims = [...new Set(tasks.flatMap(task => task.fileClaims || []).map(normalizeClaimPath))];
    if (declared !== undefined && (!Array.isArray(declared) || !declared.length))
        throw new Error('方案交付清单必须包含至少一项具体文件。');
    const deliverables = declared === undefined ? claims : [...new Set(declared.map(normalizeClaimPath))];
    const missing = deliverables.filter(file => !claims.includes(file) && (!root || !isDeliveredFile(root, file)));
    if (missing.length)
        throw new Error('有最终交付文件未分配给实施任务，且不在当前版本：' + missing.join('、'));
    return deliverables;
}

function isDeliveredFile(root, relative) {
    const file = resolveInside(root, relative);
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size === 0) return false;
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
        throw error;
    }
    const entry = normalizeClaimPath(relative);
    const options = { cwd: root, windowsHide: true, stdio: 'ignore', timeout: 10000 };
    const committed = spawnSync('git', ['cat-file', '-e', 'HEAD:' + entry], options);
    if (committed.status !== 0) return false;
    return spawnSync('git', ['diff', '--quiet', 'HEAD', '--', entry], options).status === 0;
}

function validateDeliveryAssignments(tasks, artifacts, settingsCenter) {
    for (const file of artifacts || []) {
        const owners = tasks.filter(task => (task.fileClaims || []).map(normalizeClaimPath).includes(file));
        if (/\.exe$/i.test(file) && owners.length > 1)
            throw new Error('EXE 交付文件必须由一位打包人员独立负责：' + file);
    }
    for (const task of tasks) {
        if (!exeClaims(task).length) continue;
        const provider = settingsCenter.listProviders().find(item => item.id === task.providerId);
        const assignee = settingsCenter.selectAgentExecution(task.role, task.agentProfileId);
        const native = provider?.kind === 'codex' || provider?.kind === 'custom' && /workbuddy/i.test(provider.name || '');
        if (!native || assignee?.agentId !== task.agentProfileId ||
            !assignee.permissions?.includes('terminal') || !assignee.permissions?.includes('file.write'))
            throw new Error('EXE 打包需要有终端和文件写入权限的 Codex 或 WorkBuddy：' + task.title);
    }
}
function verifyArtifacts(root, files) {
    const missing = files.filter(file => !isDeliveredFile(root, file));
    if (missing.length)
        throw new Error('交付验收失败：缺少已提交且非空的产物 ' + missing.join('、'));
}

function assertAcceptanceEvidence(command, result) {
    const isNodeTest = /(?:^|[\\/])node(?:\.exe)?$/i.test(command.file || '') &&
        (command.args || []).includes('--test');
    if (isNodeTest && !/^#\s*tests\s+[1-9]\d*\s*$/m.test(result.stdout || ''))
        throw new Error('验收命令没有执行任何测试。请添加可运行的测试，覆盖最后交付的功能。');
    if ((command.args || []).includes('unittest') &&
        !/^Ran\s+[1-9]\d*\s+tests?\s+in\s/m.test([result.stdout, result.stderr].join('\n')))
        throw new Error('Python 验收未发现实际执行的测试，请确认测试目录和文件名。');
}

function requirementClauses(goal) {
    return [...new Set(String(goal || "").split(/[\n。！？!?；;]/u)
        .map((line) => line.trim()).filter(Boolean))];
}

function validateRequirementCoverage(goal, coverage, tasks) {
    const clauses = requirementClauses(goal);
    const keys = new Set(tasks.map((task) => task.key));
    if (!clauses.length || !Array.isArray(coverage))
        throw new Error("缺少需求覆盖清单：" + clauses.join("、"));
    if (coverage.some((row) => !row || !clauses.includes(row.requirement)) || coverage.length !== clauses.length)
        throw new Error("需求覆盖清单必须逐条原样引用用户要求：" + clauses.join("、"));
    for (const clause of clauses) {
        const rows = coverage.filter((row) => row.requirement === clause);
        const row = rows[0];
        if (rows.length !== 1)
            throw new Error("需求必须有一条对应记录：" + clause);
        if (!Array.isArray(row.taskKeys) || !row.taskKeys.length || row.taskKeys.some((key) => !keys.has(key)))
            throw new Error("需求的 taskKeys 必须引用实际任务编号（" + [...keys].join("、") + "）：" + clause);
        if (typeof row.check !== "string" || !row.check.trim())
            throw new Error("需求缺少验收方法 check：" + clause);
    }
}

module.exports = { requirementClauses, validateRequirementCoverage, requestsWindowsExe, requiredExePaths, exeClaims, verifyPortableExecutable, verifyExeDelivery,
    requiredArtifactPaths, isDeliveredFile, verifyArtifacts, assertAcceptanceEvidence, validateDeliveryAssignments };

