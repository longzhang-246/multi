'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.findPython = findPython;
exports.generateImage = generateImage;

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
      const args = candidate === 'py' ? ['-3', '-c', 'import PIL'] : ['-c', 'import PIL'];
      const result = spawnSync(candidate, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 });
      if (result.status === 0) return candidate;
    } catch { /* try next */ }
  }
  return null;
}

const SCRIPT = String.raw`
import base64, json, sys, os, math
from PIL import Image, ImageDraw, ImageFont

spec = json.loads(base64.b64decode(sys.stdin.read()).decode("utf-8"))
output = spec["output"]
os.makedirs(os.path.dirname(output) or ".", exist_ok=True)
width = int(spec.get("width") or 1280)
height = int(spec.get("height") or 720)
background = spec.get("background") or "#ffffff"
image = Image.new("RGB", (width, height), background)
draw = ImageDraw.Draw(image)

def load_font(size):
    for candidate in [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\simhei.ttf", r"C:\Windows\Fonts\arial.ttf"]:
        try:
            return ImageFont.truetype(candidate, size)
        except Exception:
            pass
    return ImageFont.load_default()

font_title = load_font(max(18, int(height * 0.045)))
font_body = load_font(max(12, int(height * 0.03)))

def text_at(x, y, value, font=None, fill="#263b30"):
    draw.text((int(x), int(y)), str(value), font=font or font_body, fill=fill)

kind = spec.get("kind") or "diagram"
if kind == "chart":
    labels = [str(x) for x in (spec.get("labels") or [])]
    series = spec.get("series") or []
    title = str(spec.get("title") or "")
    chart_type = str(spec.get("chartType") or "bar").lower()
    margin_l, margin_r, margin_t, margin_b = 110, 50, 100, 100
    plot_w = max(100, width - margin_l - margin_r)
    plot_h = max(100, height - margin_t - margin_b)
    values = [float(v) for s in series for v in (s.get("values") or [])]
    max_v = max(values) if values else 1
    min_v = min(0, min(values) if values else 0)
    span = (max_v - min_v) or 1
    if title:
        text_at(margin_l, 30, title, font_title)
    draw.line([(margin_l, margin_t), (margin_l, margin_t + plot_h), (margin_l + plot_w, margin_t + plot_h)], fill="#9fb3a7", width=2)
    for tick in range(5):
        value = min_v + span * tick / 4
        y = margin_t + plot_h - (value - min_v) / span * plot_h
        draw.line([(margin_l - 8, y), (margin_l, y)], fill="#9fb3a7", width=1)
        text_at(10, y - 8, f"{value:.0f}")
    count = max(1, len(labels))
    colors = ["#2b7a58", "#4e8fbd", "#c47a3d", "#8a5f9e", "#b85450", "#6f8f4d"]
    group_w = plot_w / count
    if chart_type == "line":
        for si, item in enumerate(series):
            points = []
            for i, raw in enumerate(item.get("values") or []):
                value = float(raw)
                x = margin_l + group_w * (i + 0.5)
                y = margin_t + plot_h - (value - min_v) / span * plot_h
                points.append((x, y))
            if len(points) > 1:
                draw.line(points, fill=colors[si % len(colors)], width=3)
            for x, y in points:
                draw.ellipse([x - 5, y - 5, x + 5, y + 5], fill=colors[si % len(colors)])
    else:
        series_count = max(1, len(series))
        bar_w = max(8, group_w * 0.7 / series_count)
        for si, item in enumerate(series):
            for i, raw in enumerate(item.get("values") or []):
                value = float(raw)
                x = margin_l + group_w * i + group_w * 0.15 + si * bar_w
                y = margin_t + plot_h - (value - min_v) / span * plot_h
                draw.rectangle([x, y, x + bar_w, margin_t + plot_h], fill=colors[si % len(colors)])
    for i, label in enumerate(labels):
        text_at(margin_l + group_w * i + 6, margin_t + plot_h + 12, label)
    for si, item in enumerate(series):
        text_at(margin_l + si * 180, height - 38, f"{item.get('name') or ('系列' + str(si + 1))}", fill=colors[si % len(colors)])
else:
    if spec.get("title"):
        text_at(30, 24, spec["title"], font_title)
    for shape in (spec.get("shapes") or []):
        stype = shape.get("type") or "rect"
        x1, y1 = int(shape.get("x") or 0), int(shape.get("y") or 0)
        x2, y2 = int(shape.get("x", 0) + shape.get("w", 0)), int(shape.get("y", 0) + shape.get("h", 0))
        fill = shape.get("fill")
        outline = shape.get("outline") or "#263b30"
        line_width = int(shape.get("width") or 2)
        if stype == "rect":
            draw.rectangle([x1, y1, x2, y2], fill=fill, outline=outline, width=line_width)
        elif stype == "ellipse":
            draw.ellipse([x1, y1, x2, y2], fill=fill, outline=outline, width=line_width)
        elif stype == "line":
            draw.line([x1, y1, x2, y2], fill=outline, width=line_width)
        elif stype == "text":
            text_at(x1, y1, shape.get("text") or "", fill=fill or "#263b30")
        elif stype == "polygon":
            points = shape.get("points") or []
            if len(points) > 2:
                draw.polygon([(int(p[0]), int(p[1])) for p in points], fill=fill, outline=outline)
        if shape.get("text") and stype != "text":
            text_at(x1 + 8, y1 + 8, shape.get("text"), fill=fill or "#263b30")

image.save(output)
print(json.dumps({"ok": True, "bytes": os.path.getsize(output), "width": width, "height": height}))
`;

function generateImage(spec, outputPath, timeoutMs = 120000) {
  const python = findPython();
  if (!python) return { ok: false, error: '未找到带 Pillow 的 Python。请设置 MDC_PYTHON 指向可用的 python.exe。' };
  const payload = Buffer.from(JSON.stringify({ ...spec, output: outputPath }), 'utf8').toString('base64');
  const args = python === 'py' ? ['-3', '-c', SCRIPT] : ['-c', SCRIPT];
  const result = spawnSync(python, args, { input: payload, encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) return { ok: false, error: result.error.message };
  if (result.status !== 0) return { ok: false, error: (result.stderr || result.stdout || 'image generation failed').trim().slice(0, 3000) };
  try {
    return { ok: true, ...JSON.parse(String(result.stdout || '{}').trim().split(/\r?\n/).pop()) };
  } catch {
    return { ok: true, bytes: fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0 };
  }
}
