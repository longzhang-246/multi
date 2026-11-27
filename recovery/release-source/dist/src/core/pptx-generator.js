'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.findPython = findPython;
exports.generatePptx = generatePptx;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function findPython() {
  const candidates = [
    process.env.MDC_PYTHON,
    path.join(os.homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
    'python',
    'py',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const args = candidate === 'py' ? ['-3', '-c', 'import pptx'] : ['-c', 'import pptx'];
      const result = spawnSync(candidate, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
      if (result.status === 0) return candidate;
    } catch { /* try next */ }
  }
  return null;
}

const SCRIPT = String.raw`
import json, sys, os
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor

spec = json.loads(sys.stdin.read())
output = spec["output"]
slides = spec.get("slides") or []
if not slides:
    raise SystemExit("no slides")
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
blank = prs.slide_layouts[6]
for index, item in enumerate(slides):
    slide = prs.slides.add_slide(blank)
    title = str(item.get("title") or ("Slide %d" % (index + 1)))
    box = slide.shapes.add_textbox(Inches(0.7), Inches(0.45), Inches(11.9), Inches(0.8))
    tf = box.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    p.text = title
    p.font.size = Pt(30)
    p.font.bold = True
    p.font.color.rgb = RGBColor(0x1F, 0x4D, 0x3A)
    body = item.get("bullets") or item.get("content") or []
    if isinstance(body, str):
        body = [body]
    if body:
        body_box = slide.shapes.add_textbox(Inches(0.9), Inches(1.5), Inches(11.5), Inches(5.3))
        body_tf = body_box.text_frame
        body_tf.word_wrap = True
        for i, line in enumerate(body):
            bp = body_tf.paragraphs[0] if i == 0 else body_tf.add_paragraph()
            bp.text = str(line)
            bp.font.size = Pt(18)
            bp.space_after = Pt(10)
    notes = str(item.get("notes") or "").strip()
    if notes:
        slide.notes_slide.notes_text_frame.text = notes
os.makedirs(os.path.dirname(output) or ".", exist_ok=True)
prs.save(output)
print(json.dumps({"ok": True, "slides": len(slides), "bytes": os.path.getsize(output)}, ensure_ascii=False))
`;

function generatePptx(spec, outputPath, timeoutMs = 120000) {
  const python = findPython();
  if (!python) {
    return { ok: false, error: '未找到带 python-pptx 的 Python。请设置 MDC_PYTHON 指向可用的 python.exe。' };
  }
  const payload = JSON.stringify({ ...spec, output: outputPath });
  const args = python === 'py' ? ['-3', '-c', SCRIPT] : ['-c', SCRIPT];
  const result = spawnSync(python, args, {
    input: payload,
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) return { ok: false, error: result.error.message };
  if (result.status !== 0) return { ok: false, error: (result.stderr || result.stdout || 'python-pptx failed').trim().slice(0, 2000) };
  try {
    const parsed = JSON.parse(String(result.stdout || '{}').trim().split(/\r?\n/).pop());
    return { ok: true, ...parsed };
  } catch {
    return { ok: true, bytes: fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0 };
  }
}
