import html
import re


def _inline(value: str) -> str:
    escaped = html.escape(value.strip(), quote=False)
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    return re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", escaped)


def _cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def markdown_to_html(markdown: str) -> str:
    lines = markdown.replace("\r\n", "\n").split("\n")
    output: list[str] = []
    list_tag = ""
    index = 0
    while index < len(lines):
        line = lines[index].strip()
        if not line:
            if list_tag:
                output.append(f"</{list_tag}>")
                list_tag = ""
            index += 1
            continue
        if "|" in line and index + 1 < len(lines) and re.fullmatch(r"\|?[\s:|-]+\|?", lines[index + 1].strip()) and "-" in lines[index + 1]:
            if list_tag:
                output.append(f"</{list_tag}>")
                list_tag = ""
            headers = _cells(line)
            output.append("<div class=\"table-wrap\"><table><thead><tr>" + "".join(f"<th>{_inline(cell)}</th>" for cell in headers) + "</tr></thead><tbody>")
            index += 2
            while index < len(lines) and "|" in lines[index] and lines[index].strip():
                cells = _cells(lines[index])
                output.append("<tr>" + "".join(f"<td>{_inline(cell)}</td>" for cell in cells) + "</tr>")
                index += 1
            output.append("</tbody></table></div>")
            continue
        heading = re.match(r"^(#{1,4})\s+(.+)$", line)
        unordered = re.match(r"^[-*+]\s+(.+)$", line)
        ordered = re.match(r"^\d+[.)]\s+(.+)$", line)
        item_tag = "ul" if unordered else "ol" if ordered else ""
        if list_tag and list_tag != item_tag:
            output.append(f"</{list_tag}>")
            list_tag = ""
        if heading:
            level = len(heading.group(1)) + 1
            output.append(f"<h{level}>{_inline(heading.group(2))}</h{level}>")
        elif unordered or ordered:
            if not list_tag:
                list_tag = item_tag
                output.append(f"<{list_tag}>")
            output.append(f"<li>{_inline((unordered or ordered).group(1))}</li>")
        elif re.fullmatch(r"[-_*]{3,}", line):
            output.append("<hr>")
        elif line.startswith(">"):
            output.append(f"<blockquote>{_inline(line[1:])}</blockquote>")
        else:
            output.append(f"<p>{_inline(line)}</p>")
        index += 1
    if list_tag:
        output.append(f"</{list_tag}>")
    return "\n".join(output)


def screenshot_gallery_html(screenshots: list[dict]) -> str:
    figures = []
    allowed_prefixes = ("data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,")
    for index, screenshot in enumerate(screenshots, 1):
        data_url = str(screenshot.get("data_url") or "")
        if not data_url.startswith(allowed_prefixes):
            continue
        name = html.escape(str(screenshot.get("name") or f"会议截图 {index}"), quote=True)
        author = html.escape(str(screenshot.get("author") or "未知参会人"), quote=True)
        created_at = html.escape(str(screenshot.get("created_at") or "时间未记录"), quote=True)
        figures.append(
            f'<figure><img src="{html.escape(data_url, quote=True)}" alt="{name}" loading="lazy">'
            f'<figcaption><strong>{name}</strong><span>截图 {index} · {author} · {created_at}</span></figcaption></figure>'
        )
    if not figures:
        return ""
    return '<section class="screenshot-gallery"><h2>会议演示与截图</h2><p class="screenshot-gallery-note">会议期间保存的共享画面与白板标记，已随本纪要内嵌保存。</p><div class="screenshot-grid">' + "".join(figures) + "</div></section>"


def summary_document(title: str, meeting_code: str, summary_html: str, transcript: str | None = None) -> str:
    transcript_html = f"<details><summary>查看带时间戳的语音转录</summary><pre>{html.escape(transcript)}</pre></details>" if transcript else ""
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)} · AI 会议纪要</title>
<style>
:root{{color-scheme:light;--ink:#172033;--dim:#526179;--line:#d8e0eb;--accent:#1d4ed8;--surface:#f5f7fb}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--surface);color:var(--ink);font-family:"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;line-height:1.75}}
main{{width:100%;max-width:1600px;margin:40px auto;padding:0 24px}}header{{padding:8px 0 24px;border-bottom:1px solid var(--line)}}h1{{margin:0 0 8px;font-size:30px;line-height:1.3}}header p{{margin:0;color:var(--dim)}}
article{{width:100%;padding:28px 0}}h2{{margin:32px 0 10px;font-size:22px;line-height:1.4}}h3{{margin:26px 0 8px;font-size:18px}}h4,h5{{margin:22px 0 8px;font-size:16px}}p{{margin:10px 0}}ul,ol{{padding-left:26px}}li{{margin:6px 0}}strong{{font-weight:700}}code{{padding:2px 5px;border-radius:4px;background:#e8edf5;font-family:Consolas,monospace}}blockquote{{margin:16px 0;padding:10px 16px;border:1px solid var(--line);border-radius:10px;background:white;color:var(--dim)}}hr{{margin:28px 0;border:0;border-top:1px solid var(--line)}}
.table-wrap{{overflow-x:auto}}table{{width:100%;margin:16px 0;border-collapse:collapse;background:white}}th,td{{padding:10px 12px;border:1px solid var(--line);text-align:left;vertical-align:top}}th{{background:#eaf0f8}}
.screenshot-gallery{{margin-top:36px}}.screenshot-gallery-note{{color:var(--dim)}}.screenshot-grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:20px;margin-top:18px}}figure{{min-width:0;margin:0}}figure img{{display:block;width:100%;max-height:720px;object-fit:contain;border:1px solid var(--line);border-radius:12px;background:#eaf0f8}}figcaption{{display:flex;flex-direction:column;gap:2px;padding:10px 2px;color:var(--dim);font-size:13px;line-height:1.5;overflow-wrap:anywhere}}figcaption strong{{color:var(--ink);font-size:14px}}
details{{margin:12px 0 40px;padding:18px;border:1px solid var(--line);border-radius:12px;background:white}}summary{{cursor:pointer;font-weight:600}}pre{{max-height:560px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dim);font:inherit}}footer{{padding:20px 0 36px;border-top:1px solid var(--line);color:var(--dim);font-size:13px}}
@media(max-width:640px){{main{{margin:20px auto;padding:0 18px}}h1{{font-size:25px}}.screenshot-grid{{grid-template-columns:1fr}}}}
@media print{{body{{background:white}}main{{max-width:none;margin:0}}details,figure{{break-inside:avoid}}}}
</style>
</head>
<body><main><header><h1>{html.escape(title)}</h1><p>会议号 {html.escape(meeting_code)} · AI 会议纪要</p></header><article>{summary_html}</article>{transcript_html}<footer>由 MeetingRoom 根据录制与会议活动生成，请人工复核发言人归属、结论和行动项。</footer></main></body>
</html>"""
