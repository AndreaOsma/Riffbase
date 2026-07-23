"""Minimal PDF builder for legal/licensing summary exports (Latin-1 safe)."""
from __future__ import annotations

import io


def normalize_pdf_text(value: str) -> str:
    return (value or "").encode("latin-1", "replace").decode("latin-1")


def escape_pdf_text(value: str) -> str:
    txt = normalize_pdf_text(value)
    return txt.replace("\\", "\\\\").replace("(", r"\(").replace(")", r"\)")


def wrap_pdf_line(value: str, width: int = 92) -> list[str]:
    raw = normalize_pdf_text(value).strip()
    if not raw:
        return [""]
    words = raw.split()
    lines: list[str] = []
    cur = ""
    for word in words:
        if not cur:
            cur = word
            continue
        if len(cur) + 1 + len(word) <= width:
            cur = f"{cur} {word}"
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines or [""]


def build_simple_legal_pdf(title: str, body_lines: list[str]) -> bytes:
    per_page = 48
    chunks = [body_lines[i : i + per_page] for i in range(0, len(body_lines), per_page)] or [[""]]
    objects: list[tuple[int, bytes]] = []
    kids: list[int] = []
    font_id = 3
    next_obj = 4
    for page_lines in chunks:
        page_id = next_obj
        content_id = next_obj + 1
        next_obj += 2
        kids.append(page_id)
        stream_lines = [
            "BT",
            "/F1 11 Tf",
            "14 TL",
            "50 800 Td",
            f"({escape_pdf_text(title)}) Tj",
            "T*",
        ]
        for line in page_lines:
            stream_lines.append(f"({escape_pdf_text(line)}) Tj")
            stream_lines.append("T*")
        stream_lines.append("ET")
        stream = "\n".join(stream_lines).encode("latin-1", "replace")
        content_obj = (
            f"<< /Length {len(stream)} >>\nstream\n".encode("latin-1")
            + stream
            + b"\nendstream"
        )
        page_obj = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {content_id} 0 R >>"
        ).encode("latin-1")
        objects.append((page_id, page_obj))
        objects.append((content_id, content_obj))
    kids_refs = " ".join(f"{kid} 0 R" for kid in kids)
    objects.extend(
        [
            (1, b"<< /Type /Catalog /Pages 2 0 R >>"),
            (2, f"<< /Type /Pages /Kids [{kids_refs}] /Count {len(kids)} >>".encode("latin-1")),
            (3, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
        ]
    )
    objects.sort(key=lambda item: item[0])
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for obj_id, payload in objects:
        offsets.append(out.tell())
        out.write(f"{obj_id} 0 obj\n".encode("latin-1"))
        out.write(payload)
        out.write(b"\nendobj\n")
    xref_pos = out.tell()
    out.write(f"xref\n0 {len(offsets)}\n".encode("latin-1"))
    out.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.write(f"{off:010d} 00000 n \n".encode("latin-1"))
    out.write(
        (
            f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("latin-1")
    )
    return out.getvalue()
