from __future__ import annotations

import hashlib
import io
import zipfile

from docx import Document
from docx.table import Table
from lxml.etree import XMLSyntaxError
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from .contracts import KnowledgeError

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_TEXT = 2_000_000


def extract(source_id: str, filename: str, data: bytes) -> list[dict]:
    if not data or len(data) > MAX_FILE_BYTES:
        raise KnowledgeError("invalid_file_size")
    blocks = []
    suffix = filename.lower().rsplit(".", 1)[-1]
    try:
        if suffix == "pdf":
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                raise KnowledgeError("encrypted_pdf_unsupported")
            if len(reader.pages) > 500:
                raise KnowledgeError("too_many_pages")
            for page_number, page in enumerate(reader.pages, 1):
                content = page.get_contents()
                if content is not None and len(content.get_data()) > MAX_FILE_BYTES:
                    raise KnowledgeError("pdf_content_too_large")
                blocks.append((f"page:{page_number:04d}", page.extract_text() or ""))
        elif suffix == "docx":
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                if sum(item.file_size for item in archive.infolist()) > 30 * 1024 * 1024:
                    raise KnowledgeError("docx_expansion_too_large")
            document = Document(io.BytesIO(data))
            for index, block in enumerate(document.iter_inner_content(), 1):
                if isinstance(block, Table):
                    text = "\n".join(" | ".join(cell.text for cell in row.cells) for row in block.rows)
                else:
                    text = block.text
                blocks.append((f"block:{index:04d}", text))
        else:
            raise KnowledgeError("unsupported_document_type")
    except (PdfReadError, zipfile.BadZipFile, KeyError, ValueError, XMLSyntaxError) as exc:
        raise KnowledgeError("invalid_document") from exc
    if sum(len(text) for _, text in blocks) > MAX_TEXT:
        raise KnowledgeError("extracted_text_too_large")
    digest = hashlib.sha256(data).hexdigest()
    result = []
    for locator, text in blocks:
        text = text.strip()
        if not text:
            continue
        for index in range(0, len(text), 2000):
            part = f"{locator}:part:{index // 2000:04d}"
            identifier = hashlib.sha256(f"{source_id}\0{digest}\0{part}".encode()).hexdigest()
            result.append(
                {
                    "chunk_id": identifier,
                    "source_id": source_id,
                    "digest": digest,
                    "locator": part,
                    "text": text[index : index + 2000],
                }
            )
    if not result:
        raise KnowledgeError("no_extractable_text_ocr_required")
    return result
