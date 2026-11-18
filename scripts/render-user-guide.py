"""Render docs/USER-GUIDE.md to a nicely styled PDF via Markdown -> HTML -> headless Brave print."""
import subprocess
import sys
from pathlib import Path

from markdown_it import MarkdownIt

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs" / "USER-GUIDE.md"
HTML = ROOT / "docs" / "_user-guide.html"
OUT = ROOT / "docs" / "Syrudas-User-Guide.pdf"

BRAVE = r"C:\Users\Len\AppData\Local\BraveSoftware\Brave-Browser\Application\brave.exe"

CSS = """
@page { size: Letter; margin: 2cm 2.2cm; }
* { box-sizing: border-box; }
body {
  font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  font-size: 10.5pt; line-height: 1.55; color: #1d2126; max-width: 100%;
}
h1 {
  font-size: 22pt; color: #15210e; margin: 0 0 4pt 0;
  padding-bottom: 8pt; border-bottom: 2.5pt solid #5b8f3e;
}
h1 + p { color: #4c5558; font-size: 11pt; }
h2 {
  font-size: 14.5pt; color: #3a6b1f; margin: 20pt 0 6pt 0;
  padding-bottom: 3pt; border-bottom: 1pt solid #d7ddd0;
  page-break-after: avoid;
}
h3 { font-size: 11.5pt; color: #1d2126; margin: 12pt 0 4pt 0; page-break-after: avoid; }
p { margin: 0 0 7pt 0; }
ul, ol { margin: 0 0 8pt 0; padding-left: 20pt; }
li { margin-bottom: 3.5pt; }
li::marker { color: #5b8f3e; }
code {
  font-family: Consolas, "Courier New", monospace; font-size: 9pt;
  background: #f0f2ea; padding: 1pt 4pt; border-radius: 3pt; color: #2c4423;
}
pre {
  background: #f4f6ef; border: 1pt solid #dde2d3; border-left: 3pt solid #5b8f3e;
  border-radius: 4pt; padding: 8pt 10pt; margin: 0 0 9pt 0;
  page-break-inside: avoid;
}
pre code { background: none; padding: 0; font-size: 8.8pt; line-height: 1.45; }
table {
  border-collapse: collapse; width: 100%; margin: 0 0 10pt 0;
  page-break-inside: avoid; font-size: 9.5pt;
}
th {
  background: #eef2e6; color: #2c4423; text-align: left;
  padding: 5pt 8pt; border: 0.75pt solid #cfd6c4; font-weight: 600;
}
td { padding: 5pt 8pt; border: 0.75pt solid #d9ded0; vertical-align: top; }
tr:nth-child(even) td { background: #fafbf7; }
hr { border: none; border-top: 1pt solid #d7ddd0; margin: 14pt 0; }
a { color: #3a6b1f; text-decoration: none; }
strong { color: #15210e; }
blockquote {
  margin: 0 0 8pt 0; padding: 4pt 12pt; border-left: 3pt solid #c8d2b8; color: #4c5558;
}
"""


def main():
    md = MarkdownIt("commonmark", {"html": False}).enable("table")
    body = md.render(SRC.read_text(encoding="utf-8"))
    HTML.write_text(
        f"<!doctype html><html><head><meta charset='utf-8'>"
        f"<title>Syrudas User Guide</title><style>{CSS}</style></head>"
        f"<body>{body}</body></html>",
        encoding="utf-8",
    )
    cmd = [
        BRAVE,
        "--headless",
        "--disable-gpu",
        "--no-pdf-header-footer",
        f"--print-to-pdf={OUT}",
        str(HTML),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if not OUT.exists():
        print(proc.stdout)
        print(proc.stderr, file=sys.stderr)
        sys.exit("PDF was not produced")
    HTML.unlink(missing_ok=True)
    print("wrote", OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
