'use strict';

const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify, TextDecoder } = require('node:util');
const run = promisify(execFile);

const textExtensions = new Set(['.txt','.md','.csv','.tsv','.json','.xml','.yaml','.yml','.log','.srt','.vtt','.js','.ts','.py','.css','.html','.ini','.sql']);
const videoExtensions = new Set(['.mp4','.mov','.webm','.mkv','.m4v','.avi']);
const imageTypes = new Map([['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.png','image/png'],['.webp','image/webp']]);

function filePath(dataDir, projectId, conversationId, id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('附件编号无效');
    const scope = createHash('sha256').update(JSON.stringify([projectId, conversationId])).digest('hex');
    return path.join(dataDir, 'chat-attachments', scope, id);
}

async function saveAttachment(dataDir, projectId, conversationId, request) {
    const chunks = request[Symbol.asyncIterator]();
    const header = [];
    let headerBytes = 0;
    let firstFileChunk;
    for (;;) {
        const { value, done } = await chunks.next();
        if (done) throw new Error('附件请求缺少说明或文件内容');
        const boundary = value.indexOf(10);
        const prefix = boundary < 0 ? value : value.subarray(0, boundary);
        headerBytes += prefix.length;
        if (headerBytes > 128 * 1024) throw new Error('附件说明过长');
        header.push(prefix);
        if (boundary >= 0) {
            firstFileChunk = value.subarray(boundary + 1);
            break;
        }
    }
    const metadata = JSON.parse(Buffer.concat(header).toString('utf8'));
    const name = path.basename(String(metadata?.name || '').replace(/\\/g, '/')).replace(/[\x00-\x1f\x7f]/g, '').slice(-200);
    if (!name) throw new Error('附件缺少文件名');
    const attachment = { id: randomUUID(), name, size: 0 };
    const file = filePath(dataDir, projectId, conversationId, attachment.id);
    await fs.mkdir(path.dirname(file), { recursive: true });
    async function* fileChunks() {
        attachment.size += firstFileChunk.length;
        if (firstFileChunk.length) yield firstFileChunk;
        for (;;) {
            const { value, done } = await chunks.next();
            if (done) return;
            attachment.size += value.length;
            yield value;
        }
    }
    try {
        await pipeline(fileChunks(), createWriteStream(file, { flags: 'wx' }));
        if (!attachment.size) throw new Error('附件为空');
        return { metadata, attachment };
    } catch (error) {
        await fs.unlink(file).catch(() => {});
        if (error.code === 'ENOSPC') throw new Error('磁盘空间不足，附件未保存');
        throw error;
    }
}


const documentContextLength = 24000;
const maxPdfPages = 20;
const gitRuntime = path.resolve(__dirname, '../../../runtime/git');
const documentOptions = { timeout: 20000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 };

function documentExcerpt(label, content) {
    return {
        text: label + (content.length > documentContextLength ? '（正文较长，仅提供此范围内的开头 24,000 字符）' : '') + '：\n' +
            content.slice(0, documentContextLength),
        images: [],
    };
}

function pageNumber(text) {
    if (/^\d+$/.test(text)) return Number(text);
    const digits = '零一二三四五六七八九';
    text = text.replace(/两/g, '二');
    if (text.length === 1 && text !== '十') return digits.indexOf(text);
    if (!/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(text)) return NaN;
    const [tens, ones] = text.split('十');
    return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
}

function pdfPageRange(request) {
    const match = /第\s*([\d零一二两三四五六七八九十]+)\s*(?:页\s*)?(?:[到至–—-]\s*第?\s*([\d零一二两三四五六七八九十]+)\s*)?页/.exec(request)
        || /\bpages?\s+(\d+)(?:\s*(?:through|to|[-–])\s*(\d+))?/i.exec(request);
    if (!match) return { first: 1, last: maxPdfPages, requested: false };
    const first = pageNumber(match[1]);
    const last = match[2] ? pageNumber(match[2]) : first;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first || last - first + 1 > maxPdfPages)
        throw new Error('请指定有效的 PDF 页码，每次最多分析连续 20 页');
    return { first, last, requested: true };
}

async function runDocumentReader(mode, file, args) {
    const python = process.env.MDC_DOCUMENT_PYTHON || path.join(os.homedir(), '.cache', 'codex-runtimes',
        'codex-primary-runtime', 'dependencies', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3');
    const { stdout } = await run(python, [path.join(__dirname, 'chat-document-reader.py'), mode, file, ...args], {
        ...documentOptions, maxBuffer: 18 * 1024 * 1024,
    }).catch((error) => {
        if (error.code === 'ENOENT') throw new Error('本机缺少文档分析运行环境');
        throw new Error('文档分析组件读取失败');
    });
    const result = JSON.parse(stdout);
    if (result.error) throw new Error(result.error);
    return result;
}

async function readWorkbook(file, request) {
    const result = await runDocumentReader('excel', file, [request.slice(0, 2500)]);
    return documentExcerpt('Excel 工作表与单元格内容（保留公式，未重新计算）', result.text);
}

async function readPdf(file, request) {
    const { first, last, requested } = pdfPageRange(request);
    const executable = process.platform === 'win32' ? path.join(gitRuntime, 'ucrt64/bin/pdftotext.exe') : 'pdftotext';
    const { stdout } = await run(executable, ['-f', String(first), '-l', String(last), '-enc', 'UTF-8', '-layout', file, '-'], documentOptions)
        .catch((error) => {
            if (error.code === 'ENOENT') throw new Error('本机缺少 PDF 读取组件');
            if (/password/i.test(error.stderr || '')) throw new Error('PDF 有密码保护，请发送可打开的副本');
            if (/page range|last page|wrong page/i.test(error.stderr || '')) throw new Error('指定的 PDF 页码不存在');
            throw new Error('无法提取 PDF 正文，文件可能损坏、受保护或范围过大');
        });
    const pages = stdout.split('\f');
    if (pages.at(-1) === '') pages.pop();
    if (!pages.length || !pages.some((page) => page.trim())) {
        const scanned = await runDocumentReader('pdf', file, [String(first), String(last)]);
        return { text: '扫描 PDF 页面按顺序为第 ' + scanned.pages.join('、') + ' 页。请直接读取页面图片，只根据可辨认文字作答。' +
            (scanned.hasMore ? '本次只提供请求范围内的前 6 页图像，其余请指定页码继续。' : ''), images: scanned.images };
    }
    const content = pages.map((page, index) => '【PDF 第 ' + (first + index) + ' 页】\n' +
        (page.trim() || '此页没有可提取的文字')).join('\n\n');
    return documentExcerpt(requested ? 'PDF 指定页正文' : 'PDF 前 20 页以内的可提取正文', content);
}

function decodeXmlText(value) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, key) => {
        if (key[0] !== '#') return named[key] ?? entity;
        const number = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
        return number >= 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity;
    });
}

async function readDocx(file) {
    const executable = process.platform === 'win32' ? path.join(gitRuntime, 'usr/bin/unzip.exe') : 'unzip';
    const { stdout } = await run(executable, ['-p', file.replace(/\\/g, '/'), 'word/document.xml'], documentOptions)
        .catch((error) => {
            if (error.code === 'ENOENT') throw new Error('本机缺少 Word 读取组件');
            throw new Error('无法读取 DOCX 正文，文件可能损坏、受保护或正文过大');
        });
    const paragraphs = [];
    for (const paragraph of stdout.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)) {
        const parts = [...paragraph[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(?:tab|br)\b[^>]*\/>/g)]
            .map((item) => item[1] === undefined ? (item[0].startsWith('<w:tab') ? '\t' : '\n') : decodeXmlText(item[1]));
        if (parts.join('').trim()) paragraphs.push(parts.join(''));
    }
    if (!paragraphs.length) throw new Error('DOCX 没有可提取的文字，图片内容可以单独作为图片发送');
    return documentExcerpt('Word 正文及表格中的文字（按文档顺序，未计算排版页码）', paragraphs.join('\n'));
}

async function inspectAttachment(file, attachment, request = '') {
    const extension = path.extname(attachment.name).toLowerCase();
    if (extension === '.pdf') return readPdf(file, request);
    if (extension === '.docx') return readDocx(file);
    if (['.xlsx', '.xlsm'].includes(extension)) return readWorkbook(file, request);
    if (textExtensions.has(extension)) {
        const handle = await fs.open(file, 'r');
        try {
            const prefix = Buffer.alloc(Math.min(attachment.size, 48 * 1024));
            const { bytesRead } = await handle.read(prefix);
            const decoder = new TextDecoder('utf-8', { fatal: true });
            const text = decoder.decode(prefix.subarray(0, bytesRead), { stream: attachment.size > bytesRead });
            if (text.includes('\0')) throw new Error('文件不是 UTF-8 文本');
            return { text: 'UTF-8 文本内容' + (attachment.size > bytesRead ? '（仅提供开头 48 KiB）' : '') + '：\n' + text, images: [] };
        } finally {
            await handle.close();
        }
    }
    const imageType = imageTypes.get(extension);
    if (imageType) {
        if (attachment.size > 8 * 1024 * 1024) throw new Error('图片分析支持 8 MB 以内的图片');
        const bytes = await fs.readFile(file);
        const valid = imageType === 'image/jpeg' ? bytes[0] === 0xff && bytes[1] === 0xd8 :
            imageType === 'image/png' ? bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) :
                bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP';
        if (!valid) throw new Error('图片内容与扩展名不符');
        return { text: '附图供视觉分析。', images: ['data:' + imageType + ';base64,' + bytes.toString('base64')] };
    }
    if (!videoExtensions.has(extension))
        throw new Error('此格式已保存供下载，目前可直接分析 PDF、DOCX、XLSX/XLSM、UTF-8 文本、JPG/PNG/WebP 和常见视频');
    const tools = path.join(process.env.LOCALAPPDATA || '', 'manju-tools', 'ffmpeg', 'bin');
    const executable = (name) => process.platform === 'win32' ? path.join(tools, name + '.exe') : name;
    const options = { timeout: 12000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 };
    const { stdout } = await run(executable('ffprobe'), ['-v','error','-protocol_whitelist','file','-f', videoFormat(extension), '-show_entries','format=duration:stream=codec_type,width,height','-of','json',file], options)
        .catch(() => { throw new Error('视频无法读取，请检查文件是否损坏或媒体工具是否可用'); });
    const info = JSON.parse(stdout);
    const duration = Number(info.format?.duration);
    const video = info.streams?.find((stream) => stream.codec_type === 'video');
    if (!video || !Number.isFinite(duration) || duration <= 0) throw new Error('未读到有效视频轨道和时长');
    const hasAudio = info.streams.some((stream) => stream.codec_type === 'audio');
    const maxInlineBytes = 7 * 1024 * 1024;
    let bytes;
    let compressed = false;
    if (extension === '.mp4' && attachment.size <= maxInlineBytes) {
        bytes = await fs.readFile(file);
    } else {
        const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'multi-video-review-'));
        try {
            const output = path.join(temp, 'review.mp4');
            const bitrate = Math.min(1200, Math.floor(maxInlineBytes * 8 * 0.92 / (duration * 1000)) - 80);
            if (bitrate < 240) throw new Error('视频过长，无法在模型单次请求内保留足够清晰度。请把要审的时间段裁成独立视频后发送');
            await run(executable('ffmpeg'), ['-nostdin','-v','error','-protocol_whitelist','file','-f',videoFormat(extension),'-i',file,
                '-map','0:v:0','-map','0:a:0?','-vf','scale=720:720:force_original_aspect_ratio=decrease:force_divisible_by=2',
                '-c:v','libx264','-preset','fast','-b:v',bitrate+'k','-maxrate',bitrate+'k','-bufsize',bitrate+'k',
                '-c:a','aac','-b:a','64k','-movflags','+faststart',output], { ...options, timeout: 120000 })
                .catch(() => { throw new Error('无法生成带原音轨的视频分析副本'); });
            if ((await fs.stat(output)).size > maxInlineBytes)
                throw new Error('视频分析副本仍超过模型单次输入容量。请把要审的时间段裁成独立视频后发送');
            bytes = await fs.readFile(output);
            compressed = true;
        } finally {
            await fs.unlink(path.join(temp, 'review.mp4')).catch(() => {});
            await fs.rmdir(temp).catch(() => {});
        }
    }
    const qualities = '视频时长 ' + duration.toFixed(2) + ' 秒，原始尺寸 ' + video.width + '×' + video.height +
        (hasAudio ? '，含音轨。' : '，没有音轨。');
    return { text: qualities + (compressed ? '已提供保留完整时长的视频分析副本。' : '已提供原视频。') +
        '请按时间点报告观察到的问题，区分画面、字幕、剪辑和声音；无法确认的项目要标明。', images: [],
        video: 'data:video/mp4;base64,' + bytes.toString('base64') };
}

function videoFormat(extension) {
    if (extension === '.webm' || extension === '.mkv') return 'matroska';
    if (extension === '.avi') return 'avi';
    return 'mov';
}

module.exports = { filePath, saveAttachment, inspectAttachment };
