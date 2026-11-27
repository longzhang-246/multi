'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.findPython = findPython;
exports.generateOffice = generateOffice;
exports.generatePptx = generatePptx;
exports.generateDocx = generateDocx;
exports.generateXlsx = generateXlsx;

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
      const args = candidate === 'py' ? ['-3', '-c', 'import pptx, docx, openpyxl'] : ['-c', 'import pptx, docx, openpyxl'];
      const result = spawnSync(candidate, args, { encoding: 'utf8', windowsHide: true, timeout: 20000 });
      if (result.status === 0) return candidate;
    } catch { /* try next */ }
  }
  return null;
}

const SCRIPT = String.raw`
import base64, json, sys, os

spec = json.loads(base64.b64decode(sys.stdin.read()).decode("utf-8"))
kind = spec.get("kind")
output = spec["output"]
os.makedirs(os.path.dirname(output) or ".", exist_ok=True)
result = {"ok": True, "kind": kind}

if kind == "pptx":
    from pptx import Presentation
    from pptx.util import Inches, Pt
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN, MSO_ANCHOR

    slides = spec.get("slides") or []
    if not slides: raise SystemExit("no slides")
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]
    GREEN = RGBColor(0x2B, 0x7A, 0x58)
    DARK = RGBColor(0x16, 0x3D, 0x2D)
    MID = RGBColor(0x4F, 0x72, 0x5F)
    LIGHT = RGBColor(0xF2, 0xF9, 0xF5)
    WHITE = RGBColor(0xFF, 0xFF, 0xFF)
    GOLD = RGBColor(0xC7, 0x9A, 0x5B)
    PALE = RGBColor(0xE6, 0xF3, 0xEB)
    INK = RGBColor(0x24, 0x3A, 0x2E)

    def fill_bg(slide, color):
        bg = slide.background.fill
        bg.solid()
        bg.fore_color.rgb = color

    def add_text(slide, x, y, w, h, text, size=14, color=INK, bold=False, align=PP_ALIGN.LEFT, font="Microsoft YaHei", anchor=MSO_ANCHOR.TOP):
        box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tf = box.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = anchor
        tf.margin_left = Inches(0.02)
        tf.margin_right = Inches(0.02)
        tf.margin_top = Inches(0.01)
        tf.margin_bottom = Inches(0.01)
        p = tf.paragraphs[0]
        p.text = str(text)
        p.alignment = align
        p.font.size = Pt(size)
        p.font.bold = bold
        p.font.color.rgb = color
        p.font.name = font
        return box

    def add_rect(slide, x, y, w, h, fill=LIGHT, line=None, shape=MSO_SHAPE.ROUNDED_RECTANGLE):
        shp = slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
        shp.fill.solid()
        shp.fill.fore_color.rgb = fill
        if line is None:
            shp.line.fill.background()
        else:
            shp.line.color.rgb = line
            shp.line.width = Pt(1)
        shp.shadow.inherit = False
        return shp

    def page_frame(slide, index, total, label="MULTI 2.0"):
        add_rect(slide, 0, 0, 13.333, 0.09, GREEN, None, MSO_SHAPE.RECTANGLE)
        add_text(slide, 0.7, 0.28, 5.0, 0.3, label, 9, MID, True)
        add_text(slide, 11.8, 7.05, 0.9, 0.25, f"{index + 1:02d} / {total:02d}", 9, MID, False, PP_ALIGN.RIGHT)
        add_rect(slide, 0.7, 6.98, 11.9, 0.012, RGBColor(0xD9, 0xE8, 0xDE), None, MSO_SHAPE.RECTANGLE)

    def split_bullet(value):
        text = str(value or "").strip()
        for sep in ["：", ":", "——", "—", "|"]:
            pos = text.find(sep)
            if 0 < pos < len(text) - 1:
                return text[:pos].strip(), text[pos + 1:].strip()
        if len(text) <= 34:
            return text, ""
        cut = -1
        for mark in ["。", "；", "，"]:
            pos = text.find(mark, 10)
            if pos > 0 and (cut < 0 or pos < cut):
                cut = pos
        if cut > 0:
            return text[:cut].strip(), text[cut + 1:].strip()
        return text[:22].strip(), text[22:].strip()

    def cover(slide, item, index, total):
        fill_bg(slide, DARK)
        add_rect(slide, 0, 0, 0.18, 7.5, GREEN, None, MSO_SHAPE.RECTANGLE)
        add_rect(slide, 9.9, -1.4, 4.7, 4.7, RGBColor(0x1E, 0x4A, 0x37), None, MSO_SHAPE.OVAL)
        add_rect(slide, 11.2, 5.5, 3.0, 3.0, RGBColor(0x24, 0x57, 0x41), None, MSO_SHAPE.OVAL)
        add_text(slide, 0.9, 0.85, 8.8, 0.35, "MULTI / PRODUCT BRIEF", 10, GOLD, True)
        title = str(item.get("title") or "Multi")
        add_text(slide, 0.9, 1.55, 10.8, 1.55, title, 40, WHITE, True)
        subtitle = str(item.get("subtitle") or item.get("description") or "多模型协作与交付操作台")
        add_text(slide, 0.92, 3.25, 9.6, 1.1, subtitle, 18, RGBColor(0xD8, 0xEC, 0xE0))
        add_rect(slide, 0.92, 4.65, 1.2, 0.06, GOLD, None, MSO_SHAPE.RECTANGLE)
        add_text(slide, 0.92, 5.0, 8.8, 0.7, str(item.get("tagline") or "把多个模型组织成一支能交付的团队"), 14, RGBColor(0xC9, 0xDD, 0xD1))
        add_text(slide, 0.92, 6.6, 8.0, 0.3, "Multi 2.0.0 · 本地多模型项目群", 10, RGBColor(0x9C, 0xB8, 0xA7))
        page_frame(slide, index, total, "MULTI · 2.0")

    def section(slide, item, index, total):
        fill_bg(slide, GREEN)
        add_rect(slide, 0, 0, 13.333, 7.5, GREEN, None, MSO_SHAPE.RECTANGLE)
        add_rect(slide, 9.7, -1.2, 4.8, 4.8, RGBColor(0x35, 0x8B, 0x67), None, MSO_SHAPE.OVAL)
        add_text(slide, 0.9, 1.2, 1.2, 0.9, f"{index + 1:02d}", 54, RGBColor(0xBF, 0xDD, 0xCC), True)
        add_text(slide, 0.9, 2.35, 10.8, 1.2, str(item.get("title") or ""), 38, WHITE, True)
        add_text(slide, 0.92, 3.75, 10.0, 1.1, str(item.get("description") or item.get("subtitle") or ""), 17, RGBColor(0xDD, 0xEF, 0xE4))
        add_rect(slide, 0.92, 5.2, 1.2, 0.06, GOLD, None, MSO_SHAPE.RECTANGLE)
        page_frame(slide, index, total, "MULTI · SECTION")

    total = len(slides)
    for index, item in enumerate(slides):
        slide = prs.slides.add_slide(blank)
        layout = str(item.get("layout") or ("cover" if index == 0 else "content")).lower()
        if layout == "cover":
            cover(slide, item, index, total)
            if item.get("notes"): slide.notes_slide.notes_text_frame.text = str(item["notes"])
            continue
        if layout == "section":
            section(slide, item, index, total)
            if item.get("notes"): slide.notes_slide.notes_text_frame.text = str(item["notes"])
            continue
        fill_bg(slide, WHITE)
        add_rect(slide, 0, 0, 13.333, 0.12, GREEN, None, MSO_SHAPE.RECTANGLE)
        add_text(slide, 0.7, 0.48, 11.9, 0.55, str(item.get("title") or ""), 27, DARK, True)
        subtitle = str(item.get("subtitle") or "")
        if subtitle:
            add_text(slide, 0.72, 1.05, 11.7, 0.3, subtitle, 10, MID)
        add_rect(slide, 0.72, 1.42, 1.0, 0.055, GOLD, None, MSO_SHAPE.RECTANGLE)
        bullets = item.get("bullets") or item.get("content") or []
        if isinstance(bullets, str): bullets = [bullets]
        bullets = [str(b) for b in bullets if str(b).strip()][:6]
        if bullets:
            count = len(bullets)
            cols = 1 if count <= 2 else 2
            rows = max(1, (count + cols - 1) // cols)
            gap = 0.18
            top = 1.78
            left = 0.7
            total_w = 11.95
            card_w = (total_w - gap * (cols - 1)) / cols
            card_h = min(2.35, (6.55 - top - gap * (rows - 1)) / rows)
            for i, bullet in enumerate(bullets):
                col = i % cols
                row = i // cols
                x = left + col * (card_w + gap)
                y = top + row * (card_h + gap)
                title, body = split_bullet(bullet)
                add_rect(slide, x, y, card_w, card_h, LIGHT, RGBColor(0xD9, 0xE9, 0xDF))
                add_rect(slide, x, y, 0.075, card_h, GREEN if i % 2 == 0 else GOLD, None, MSO_SHAPE.RECTANGLE)
                add_text(slide, x + 0.22, y + 0.16, 0.42, 0.32, f"{i + 1:02d}", 11, GREEN, True)
                add_text(slide, x + 0.65, y + 0.15, card_w - 0.85, 0.48, title, 15, DARK, True)
                if body:
                    add_text(slide, x + 0.65, y + 0.67, card_w - 0.85, card_h - 0.78, body, 11.5, INK)
        else:
            add_text(slide, 0.9, 2.0, 11.0, 3.0, str(item.get("description") or ""), 18, INK)
        page_frame(slide, index, total)
        if item.get("notes"): slide.notes_slide.notes_text_frame.text = str(item["notes"])
    prs.save(output); result["slides"] = len(slides)

elif kind == "docx":
    from docx import Document
    from docx.shared import Pt
    doc = Document()
    if spec.get("title"):
        doc.add_heading(str(spec["title"]), 0)
    for block in (spec.get("blocks") or spec.get("paragraphs") or []):
        if isinstance(block, str):
            doc.add_paragraph(block); continue
        btype = block.get("type") or "paragraph"
        text = str(block.get("text") or "")
        if btype == "heading":
            doc.add_heading(text, int(block.get("level") or 1))
        elif btype == "bullet":
            doc.add_paragraph(text, style="List Bullet")
        elif btype == "number":
            doc.add_paragraph(text, style="List Number")
        elif btype == "table":
            rows = block.get("rows") or []
            if rows:
                table = doc.add_table(rows=len(rows), cols=len(rows[0]))
                table.style = "Table Grid"
                for r, row in enumerate(rows):
                    for c, value in enumerate(row):
                        table.cell(r, c).text = str(value)
        else:
            doc.add_paragraph(text)
    doc.save(output); result["blocks"] = len(spec.get("blocks") or spec.get("paragraphs") or [])

elif kind == "xlsx":
    import openpyxl
    from openpyxl.styles import Font
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    sheets = spec.get("sheets") or []
    if not sheets: raise SystemExit("no sheets")
    for sheet in sheets:
        ws = wb.create_sheet(str(sheet.get("name") or "Sheet"))
        rows = sheet.get("rows") or []
        for row in rows:
            ws.append([str(cell) if cell is not None else "" for cell in row])
        if rows and sheet.get("header", True):
            for cell in ws[1]: cell.font = Font(bold=True)
        widths = {}
        for row in rows:
            for i, value in enumerate(row):
                widths[i] = max(widths.get(i, 10), min(50, len(str(value)) + 4))
        for i, width in widths.items():
            ws.column_dimensions[openpyxl.utils.get_column_letter(i + 1)].width = width
    wb.save(output); result["sheets"] = len(sheets)

else:
    raise SystemExit("unsupported kind: %s" % kind)

result["bytes"] = os.path.getsize(output)
print(json.dumps(result, ensure_ascii=False))
`;

function generateOffice(kind, spec, outputPath, timeoutMs = 120000) {
  const python = findPython();
  if (!python) {
    return { ok: false, error: '未找到带 python-pptx/python-docx/openpyxl 的 Python。请设置 MDC_PYTHON 指向可用的 python.exe。' };
  }
  const payload = Buffer.from(JSON.stringify({ ...spec, kind, output: outputPath }), 'utf8').toString('base64');
  const args = python === 'py' ? ['-3', '-c', SCRIPT] : ['-c', SCRIPT];
  const result = spawnSync(python, args, {
    input: payload,
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) return { ok: false, error: result.error.message };
  if (result.status !== 0) return { ok: false, error: (result.stderr || result.stdout || 'office generation failed').trim().slice(0, 3000) };
  try {
    const parsed = JSON.parse(String(result.stdout || '{}').trim().split(/\r?\n/).pop());
    return { ok: true, ...parsed };
  } catch {
    return { ok: true, bytes: fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0 };
  }
}

function generatePptx(spec, outputPath, timeoutMs) {
  return generateOffice('pptx', spec, outputPath, timeoutMs);
}
function generateDocx(spec, outputPath, timeoutMs) {
  return generateOffice('docx', spec, outputPath, timeoutMs);
}
function generateXlsx(spec, outputPath, timeoutMs) {
  return generateOffice('xlsx', spec, outputPath, timeoutMs);
}
