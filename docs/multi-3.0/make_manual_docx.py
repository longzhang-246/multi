# -*- coding: utf-8 -*-
"""Build the Multi 3.0 manual DOCX from the maintained Markdown source."""
import re
from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(r"D:\Multi3-takeover-706bd7d\source")
MD = ROOT / "docs" / "multi-3.0" / "MANUAL-3.0.md"
OUT = ROOT / "docs" / "multi-3.0" / "Multi-3.0-使用与处理逻辑说明书.docx"

FONT = "微软雅黑"
MONO = "Consolas"
INK = RGBColor(0x1D, 0x1D, 0x1F)
MUTED = RGBColor(0x6E, 0x6E, 0x73)
BLUE = RGBColor(0x00, 0x71, 0xE3)
GREEN = RGBColor(0x1D, 0x7A, 0x4C)


def set_east_asia(run, font=FONT):
    run.font.name = font
    run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), font)


def shade(element, color):
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), color)
    element.append(shd)


def bottom_border(paragraph, color="0071E3", size="12"):
    pPr = paragraph._p.get_or_add_pPr()
    pBdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), size)
    bottom.set(qn("w:space"), "8")
    bottom.set(qn("w:color"), color)
    pBdr.append(bottom)
    pPr.append(pBdr)


def field(paragraph, instruction):
    run = paragraph.add_run()
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = instruction
    separate = OxmlElement("w:fldChar")
    separate.set(qn("w:fldCharType"), "separate")
    text = OxmlElement("w:t")
    text.text = " "
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    run._r.append(begin)
    run._r.append(instr)
    run._r.append(separate)
    run._r.append(text)
    run._r.append(end)


def add_inline(paragraph, text, size=10.5, color=INK):
    pattern = re.compile(r"(\*\*.+?\*\*|`[^`]+`)")
    pos = 0
    for match in pattern.finditer(text):
        if match.start() > pos:
            run = paragraph.add_run(text[pos:match.start()])
            run.font.size = Pt(size)
            run.font.color.rgb = color
            set_east_asia(run)
        token = match.group(0)
        if token.startswith("**"):
            run = paragraph.add_run(token[2:-2])
            run.bold = True
            run.font.size = Pt(size)
            run.font.color.rgb = color
            set_east_asia(run)
        else:
            run = paragraph.add_run(token[1:-1])
            run.font.name = MONO
            run.font.size = Pt(size - 0.7)
            run.font.color.rgb = RGBColor(0x3A, 0x3A, 0x3C)
            shade(run._element.get_or_add_rPr(), "F1F2F4")
        pos = match.end()
    if pos < len(text):
        run = paragraph.add_run(text[pos:])
        run.font.size = Pt(size)
        run.font.color.rgb = color
        set_east_asia(run)


def setup_styles(doc):
    normal = doc.styles["Normal"]
    normal.font.name = FONT
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = INK
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    normal.paragraph_format.line_spacing = 1.55
    normal.paragraph_format.space_after = Pt(4)

    h1 = doc.styles["Heading 1"]
    h1.font.name = FONT
    h1.font.size = Pt(19)
    h1.font.bold = True
    h1.font.color.rgb = INK
    h1._element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    h1.paragraph_format.space_before = Pt(14)
    h1.paragraph_format.space_after = Pt(8)
    h1.paragraph_format.keep_with_next = True
    h1.paragraph_format.page_break_before = True

    h2 = doc.styles["Heading 2"]
    h2.font.name = FONT
    h2.font.size = Pt(13.5)
    h2.font.bold = True
    h2.font.color.rgb = BLUE
    h2._element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    h2.paragraph_format.space_before = Pt(12)
    h2.paragraph_format.space_after = Pt(5)
    h2.paragraph_format.keep_with_next = True

    for style_name in ("List Bullet", "List Bullet 2"):
        style = doc.styles[style_name]
        style.font.name = FONT
        style.font.size = Pt(10.5)
        style._element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
        style.paragraph_format.line_spacing = 1.5
        style.paragraph_format.space_after = Pt(2)
        style.paragraph_format.left_indent = Cm(0.85)
        style.paragraph_format.first_line_indent = Cm(-0.45)


def setup_page(doc):
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.2)
    section.bottom_margin = Cm(2.0)
    section.left_margin = Cm(2.3)
    section.right_margin = Cm(2.3)
    section.header_distance = Cm(1.0)
    section.footer_distance = Cm(0.9)
    section.different_first_page_header_footer = True

    header = section.header.paragraphs[0]
    header.paragraph_format.tab_stops.add_tab_stop(Cm(16.2), 2)  # right tab
    left = header.add_run("Multi 3.0 使用与处理逻辑说明书")
    left.font.size = Pt(8)
    left.font.color.rgb = MUTED
    set_east_asia(left)
    header.add_run("\t")
    right = header.add_run("内部测试版")
    right.font.size = Pt(8)
    right.font.color.rgb = MUTED
    set_east_asia(right)

    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = footer.add_run("第 ")
    run.font.size = Pt(8)
    run.font.color.rgb = MUTED
    field(footer, "PAGE")
    run = footer.add_run(" 页")
    run.font.size = Pt(8)
    run.font.color.rgb = MUTED


def add_cover(doc):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(100)
    p.paragraph_format.space_after = Pt(0)
    run = p.add_run("MULTI 3.0")
    run.font.name = "Segoe UI"
    run.font.size = Pt(15)
    run.font.bold = True
    run.font.color.rgb = BLUE
    run.font.letter_spacing = Pt(3)

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(18)
    p.paragraph_format.space_after = Pt(8)
    run = p.add_run("使用与处理逻辑说明书")
    run.font.name = FONT
    run.font.size = Pt(38)
    run.font.bold = True
    run.font.color.rgb = INK
    set_east_asia(run)

    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(6)
    run = p.add_run("从安装、项目、需求、计划、任务，到审查、交付、发布与故障处理")
    run.font.size = Pt(13)
    run.font.color.rgb = MUTED
    set_east_asia(run)
    bottom_border(p, "0071E3", "16")

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(34)
    p.paragraph_format.space_after = Pt(4)
    run = p.add_run("3.0.0-internal")
    run.font.name = "Segoe UI"
    run.font.size = Pt(12)
    run.font.bold = True
    run.font.color.rgb = GREEN

    table = doc.add_table(rows=4, cols=2)
    table.autofit = False
    table.columns[0].width = Cm(3.2)
    table.columns[1].width = Cm(11.5)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    values = [
        ("文档版本", "1.0"),
        ("适用系统", "Windows 10 / 11"),
        ("安装方式", "MSI（当前用户）/ 桌面版"),
        ("发布状态", "内部测试，未签名"),
    ]
    for row, (key, value) in zip(table.rows, values):
        row.cells[0].width = Cm(3.2)
        row.cells[1].width = Cm(11.5)
        for cell, text, bold in ((row.cells[0], key, True), (row.cells[1], value, False)):
            cell.paragraphs[0].text = ""
            run = cell.paragraphs[0].add_run(text)
            run.font.size = Pt(9.5)
            run.font.bold = bold
            run.font.color.rgb = MUTED if bold else INK
            set_east_asia(run)

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(60)
    run = p.add_run("内部资料 · 请勿对外分发")
    run.font.size = Pt(9)
    run.font.color.rgb = MUTED
    set_east_asia(run)

    doc.add_page_break()


def add_toc(doc, chapters):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(12)
    run = p.add_run("目录")
    run.font.size = Pt(24)
    run.font.bold = True
    run.font.color.rgb = INK
    set_east_asia(run)
    p = doc.add_paragraph()
    run = p.add_run("按章节编号导航；页码见页脚。")
    run.font.size = Pt(8.5)
    run.font.color.rgb = MUTED
    set_east_asia(run)
    for title in chapters:
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(5)
        p.paragraph_format.line_spacing = 1.2
        p.paragraph_format.left_indent = Cm(0.15)
        run = p.add_run(title)
        run.font.size = Pt(10.5)
        run.font.color.rgb = INK
        set_east_asia(run)


def add_code_block(doc, lines):
    for line in lines:
        p = doc.add_paragraph()
        p.paragraph_format.left_indent = Cm(0.35)
        p.paragraph_format.right_indent = Cm(0.25)
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.05
        shade(p._p.get_or_add_pPr(), "F5F5F7")
        run = p.add_run(line if line else " ")
        run.font.name = MONO
        run.font.size = Pt(8.6)
        run.font.color.rgb = RGBColor(0x2C, 0x2C, 0x2E)
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_after = Pt(2)


def add_table(doc, rows):
    if not rows:
        return
    cols = len(rows[0])
    table = doc.add_table(rows=len(rows), cols=cols)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = True
    for r, row in enumerate(rows):
        for c, text in enumerate(row):
            cell = table.cell(r, c)
            cell.text = ""
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.25
            add_inline(p, text.strip(), size=9)
            if r == 0:
                shade(cell._tc.get_or_add_tcPr(), "EAF2FF")
                for run in p.runs:
                    run.bold = True
                    run.font.color.rgb = INK
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def build():
    text = MD.read_text(encoding="utf-8")
    lines = text.splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith("## 1."))
    lines = lines[start:]

    doc = Document()
    setup_styles(doc)
    setup_page(doc)
    doc.core_properties.title = "Multi 3.0 使用与处理逻辑说明书"
    doc.core_properties.author = "Multi AI Studio"
    doc.core_properties.subject = "操作逻辑与处理逻辑"
    add_cover(doc)
    chapters = [line[3:].strip() for line in lines if line.startswith("## ")]
    add_toc(doc, chapters)

    i = 0
    paragraph = []
    first_h1 = True

    def flush():
        nonlocal paragraph
        if not paragraph:
            return
        text_block = " ".join(part.strip() for part in paragraph if part.strip())
        paragraph = []
        if not text_block:
            return
        p = doc.add_paragraph()
        p.paragraph_format.first_line_indent = Pt(21)
        add_inline(p, text_block)

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        if stripped.startswith("```"):
            flush()
            i += 1
            code = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            i += 1
            add_code_block(doc, code)
            continue

        image_match = re.match(r"^!\[(.*?)\]\((.+?)\)$", stripped)
        if image_match:
            flush()
            path = image_match.group(2)
            if Path(path).exists():
                p = doc.add_paragraph()
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                p.paragraph_format.space_before = Pt(6)
                p.paragraph_format.space_after = Pt(2)
                p.add_run().add_picture(path, width=Cm(15.2))
                caption = doc.add_paragraph()
                caption.alignment = WD_ALIGN_PARAGRAPH.CENTER
                caption.paragraph_format.space_after = Pt(8)
                crun = caption.add_run(image_match.group(1))
                crun.font.size = Pt(8.5)
                crun.font.color.rgb = MUTED
                set_east_asia(crun)
            i += 1
            continue

        if stripped.startswith("|") and i + 1 < len(lines) and re.match(r"^\|[\s:|-]+\|$", lines[i + 1].strip()):
            flush()
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                row = [cell.strip() for cell in lines[i].strip().strip("|").split("|")]
                if not re.match(r"^[\s:|-]+$", "".join(row)):
                    rows.append(row)
                i += 1
            add_table(doc, rows)
            continue

        if stripped.startswith("### "):
            flush()
            p = doc.add_paragraph(style="Heading 2")
            if stripped.startswith("### 3.3"):
                p.paragraph_format.page_break_before = True
            add_inline(p, stripped[4:], size=13.5, color=BLUE)
            i += 1
            continue

        if stripped.startswith("## "):
            flush()
            p = doc.add_paragraph(style="Heading 1")
            add_inline(p, stripped[3:], size=19, color=INK)
            i += 1
            continue

        if stripped.startswith(">"):
            flush()
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.4)
            p.paragraph_format.right_indent = Cm(0.3)
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(6)
            shade(p._p.get_or_add_pPr(), "FFF8E8")
            add_inline(p, stripped.lstrip("> ").strip(), size=9.5, color=RGBColor(0x6B, 0x4F, 0x16))
            i += 1
            continue

        if re.match(r"^\d+\. ", stripped):
            flush()
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.85)
            p.paragraph_format.first_line_indent = Cm(-0.45)
            p.paragraph_format.space_after = Pt(2)
            add_inline(p, stripped)
            i += 1
            continue

        if stripped.startswith("- "):
            flush()
            p = doc.add_paragraph(style="List Bullet")
            add_inline(p, stripped[2:])
            i += 1
            continue

        if stripped in ("", "---"):
            flush()
            i += 1
            continue

        paragraph.append(stripped)
        i += 1

    flush()

    # Update fields (TOC) when opened in Word.
    settings = doc.settings._element
    update = OxmlElement("w:updateFields")
    update.set(qn("w:val"), "true")
    settings.append(update)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    print(OUT)
    print(f"paragraphs={len(doc.paragraphs)} tables={len(doc.tables)}")


if __name__ == "__main__":
    build()
