import base64
import io
import json
import re
import sys

def workbook(file, request):
    from openpyxl import load_workbook
    from openpyxl.utils.cell import range_boundaries

    with open(file, "rb") as stream:
        book = load_workbook(stream, read_only=True, data_only=False, keep_links=False)
        try:
            selected = [name for name in book.sheetnames if name.casefold() in request.casefold()]
            names = selected or book.sheetnames[:12]
            match = re.search(r"(?<![A-Z0-9])([A-Z]{1,3}[1-9]\d*\s*[:：]\s*[A-Z]{1,3}[1-9]\d*)(?!\d)", request, re.I)
            bounds = range_boundaries(re.sub(r"\s+", "", match[1]).replace("：", ":").upper()) if match else None
            if bounds and (bounds[0] > bounds[2] or bounds[1] > bounds[3] or bounds[2] > 16384 or bounds[3] > 1048576):
                raise ValueError("Excel 单元格范围无效")
            output = ["工作簿全部工作表：" + "、".join(book.sheetnames)]
            remaining_cells = 2400
            for name in names:
                sheet = book[name]
                if not hasattr(sheet, "iter_rows"):
                    output.append("【" + name + "】图表工作表，未提取单元格")
                    continue
                first_col, first_row, end_col, end_row = bounds or (1, 1, sheet.max_column or 16, sheet.max_row or 80)
                last_col = min(end_col, first_col + 15)
                last_row = min(end_row, first_row + 79, first_row - 1 + remaining_cells // (last_col - first_col + 1))
                if last_row < first_row:
                    output.append("其余工作表请指定名称后单独分析。")
                    break
                remaining_cells -= (last_row - first_row + 1) * (last_col - first_col + 1)
                output.append(f"【工作表 {name}】第 {first_row}–{last_row} 行、第 {first_col}–{last_col} 列")
                if last_row < end_row or last_col < end_col:
                    output.append("此处是部分范围。其余内容可单独指定工作表和范围。")
                for index, row in enumerate(sheet.iter_rows(min_row=first_row, max_row=last_row, min_col=first_col, max_col=last_col), first_row):
                    values = ["{}={}".format(cell.coordinate, str(cell.value)[:400]) for cell in row if cell.value is not None]
                    if values:
                        output.append(f"行 {index}  " + " | ".join(values))
            if len(names) < len(book.sheetnames):
                output.append("仅展开以上工作表。其他工作表可按名称单独分析。")
            return {"text": "\n".join(output)}
        finally:
            book.close()

def scanned_pdf(file, first, last):
    import pypdfium2 as pdfium

    document = pdfium.PdfDocument(file)
    images = []
    pages = []
    try:
        if first > len(document):
            raise ValueError("指定的 PDF 页码不存在")
        for number in range(first, min(last, len(document), first + 5) + 1):
            page = document[number - 1]
            try:
                bitmap = page.render(scale=min(2.2, 1900 / max(page.get_size())))
                try:
                    target = io.BytesIO()
                    bitmap.to_pil().convert("RGB").save(target, format="JPEG", quality=84)
                    images.append("data:image/jpeg;base64," + base64.b64encode(target.getvalue()).decode())
                    pages.append(number)
                finally:
                    bitmap.close()
            finally:
                page.close()
        return {"images": images, "pages": pages, "hasMore": min(last, len(document)) > pages[-1]}
    finally:
        document.close()

def main():
    mode, file, *args = sys.argv[1:]
    try:
        result = workbook(file, args[0]) if mode == "excel" else scanned_pdf(file, int(args[0]), int(args[1]))
        print(json.dumps(result, ensure_ascii=True))
    except ValueError as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=True))
    except ImportError:
        print(json.dumps({"error": "本机缺少 Excel 或扫描 PDF 读取组件"}, ensure_ascii=True))
    except Exception:
        print(json.dumps({"error": "无法读取文档。请检查文件是否有效或受保护"}, ensure_ascii=True))

if __name__ == "__main__":
    main()
