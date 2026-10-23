"""导览讲解内容包 → 知识 bundle 的确定性转换。

内容包（`guide-baseline-content/1.0`）是给人写、给人审的格式：
`facts` 用便于编辑的键，`context` / `unknowns` / `qa_seeds` 用自然语言数组。
本模块只做两件事：**校验**与**搬运**。它不补造任何史实——
缺字段就报错，绝不填默认值；`inventory_number` 缺失时使用显式内部占位键
（`internal.<entity_id>`），并由 `internal_identifiers()` 回报，避免把占位值当馆藏号使用。

维度口径见 `docs/knowledge-content-package.md`：12 维度对齐 `12` 号
Golden Conversation Set 的 NQ-01~12。覆盖率的用途是**暴露内容缺口**，
不是给内容打分。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

from .contracts import KnowledgeError

PACKAGE_SCHEMA = "guide-baseline-content/1.0"
IDENTIFIER = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$")
INTERNAL_PREFIX = "internal."

#: 12 维度 → 承载该维度的内容包键。顺序即报告顺序。
DIMENSIONS: tuple[tuple[str, str, tuple[str, ...], tuple[str, ...]], ...] = (
    ("category", "品类", ("category",), ()),
    ("period", "年代", ("period",), ()),
    ("size", "体量", ("size",), ("_cm", "_mm", "_m", "_kg", "_g")),
    ("material", "材质", ("material",), ()),
    ("technique", "工艺", ("technique",), ()),
    ("function", "用途", ("function", "use"), ()),
    ("provenance", "来源·出土", ("provenance", "discovery_location"), ()),
    ("decoration", "纹饰", ("decoration", "ornament"), ()),
    ("background", "历史背景", ("background", "history"), ()),
    ("relation", "同类关系", ("relation", "comparison"), ()),
    ("controversy", "学术争议", ("controversy", "debate"), ()),
    ("overview", "综合概述", ("overview", "summary"), ()),
)

#: 内容包每件展品允许出现的键。出现其他键即报错，避免拼写错误被静默丢弃。
EXHIBIT_FIELDS = frozenset(
    {
        "exhibit_id",
        "museum_id",
        "gallery_id",
        "name",
        "aliases",
        "museum",
        "inventory_number",
        "facts",
        "context",
        "unknowns",
        "qa_seeds",
        "sources",
    }
)

_RIGHTS = "公开网页资料，仅作内容来源与引用标注；正式商用前须取得馆方书面授权"


class ContentPackageError(KnowledgeError):
    """内容包自身的问题；一律 fail-closed，不猜、不补。"""


def _fail(code: str) -> ContentPackageError:
    return ContentPackageError(code)


def dimension_coverage(facts: dict, context: list | None = None) -> dict:
    """按 12 维度算出覆盖情况。`context` 只计入「历史背景」这一维度。"""
    covered: list[str] = []
    missing: list[str] = []
    for name, _label, keys, suffixes in DIMENSIONS:
        hit = any(key in facts for key in keys)
        if not hit and suffixes:
            hit = any(key.endswith(suffixes) for key in facts)
        if not hit and name == "background":
            hit = bool(context)
        (covered if hit else missing).append(name)
    return {
        "covered": covered,
        "missing": missing,
        "score": f"{len(covered)}/{len(DIMENSIONS)}",
        "missing_labels": [label for name, label, _, _ in DIMENSIONS if name in missing],
    }


def source_id_for(url: str) -> str:
    """同一条 URL 恒得同一个 source_id，便于多件展品复用与幂等重跑。"""
    digest = hashlib.sha1(url.strip().encode("utf-8")).hexdigest()[:12]
    return f"web.{digest}"


def _require(condition: bool, code: str) -> None:
    if not condition:
        raise _fail(code)


def _description(exhibit: dict, facts: dict) -> str:
    """描述字段只从已有内容里取，取不到就报错。"""
    for key in ("overview", "summary"):
        value = facts.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    for text in exhibit.get("context") or []:
        if isinstance(text, str) and text.strip():
            return text.strip()
    for key in ("category", "period"):
        value = facts.get(key)
        if isinstance(value, str) and value.strip():
            return f"{value.strip()}（{exhibit['name']}）"
    raise _fail("content_package_missing_description")


def _materials(facts: dict) -> list[str]:
    value = facts.get("material")
    _require(isinstance(value, str) and value.strip() != "", "content_package_missing_material")
    return [value.strip()]


def _resolve_museum(exhibit: dict, package: dict, mapping: dict[str, str]):
    """展品级 > 馆名映射 > 映射里的默认馆（键为空串）> 包级 museum_id。都不给就报错。"""
    return (
        exhibit.get("museum_id")
        or mapping.get(str(exhibit.get("museum") or ""))
        or mapping.get("")
        or package.get("museum_id")
    )


def to_bundle(
    package: dict,
    *,
    museum_ids: dict[str, str] | None = None,
    museum_id: str | None = None,
    gallery_id: str = "default",
) -> dict:
    """把内容包转成知识 bundle。纯函数：不读库、不写库、不访问网络。"""
    _require(package.get("schema") == PACKAGE_SCHEMA, "unsupported_package_schema")
    _require(IDENTIFIER.match(str(gallery_id or "")), "content_package_invalid_gallery_id")
    exhibits = package.get("exhibits")
    _require(isinstance(exhibits, list) and len(exhibits) > 0, "content_package_empty")
    mapping = dict(museum_ids or {})
    if museum_id:
        mapping.setdefault("", museum_id)

    sources: dict[str, dict] = {}
    entities: list[dict] = []
    converted: list[dict] = []
    seen: set[str] = set()

    for exhibit in exhibits:
        _require(isinstance(exhibit, dict), "content_package_invalid_exhibit")
        unknown = set(exhibit) - EXHIBIT_FIELDS
        if unknown:
            raise _fail(f"content_package_unknown_field:{min(unknown)}")

        exhibit_id = exhibit.get("exhibit_id")
        _require(
            isinstance(exhibit_id, str) and bool(IDENTIFIER.match(exhibit_id)), "content_package_invalid_exhibit_id"
        )
        _require(exhibit_id not in seen, "content_package_duplicate_exhibit_id")
        seen.add(exhibit_id)

        name = exhibit.get("name")
        _require(isinstance(name, str) and name.strip() != "", "content_package_missing_name")

        facts = exhibit.get("facts")
        _require(isinstance(facts, dict) and bool(facts), "content_package_missing_facts")
        period = facts.get("period")
        _require(isinstance(period, str) and period.strip() != "", "content_package_missing_period")

        urls = exhibit.get("sources")
        _require(
            isinstance(urls, list) and bool(urls) and all(isinstance(u, str) and u.strip() for u in urls),
            "content_package_missing_sources",
        )

        source_ids: list[str] = []
        for url in urls:
            sid = source_id_for(url)
            if sid not in sources:
                museum = exhibit.get("museum") or ""
                title = f"{museum}｜{name} 公开资料" if museum else f"{name} 公开资料"
                sources[sid] = {
                    "source_id": sid,
                    "title": title,
                    "source_type": "publication",
                    "authority": "A2",
                    "citation": url.strip(),
                    "rights": _RIGHTS,
                    "review_status": "draft",
                    "version": 1,
                }
            if sid not in source_ids:
                source_ids.append(sid)

        resolved_museum = _resolve_museum(exhibit, package, mapping)
        _require(
            isinstance(resolved_museum, str) and bool(IDENTIFIER.match(resolved_museum)),
            "content_package_missing_museum_id",
        )
        resolved_gallery = exhibit.get("gallery_id") or package.get("gallery_id") or gallery_id
        _require(IDENTIFIER.match(str(resolved_gallery)), "content_package_invalid_gallery_id")

        aliases = [a for a in (exhibit.get("aliases") or []) if isinstance(a, str) and a.strip()]
        entities.append(
            {
                "entity_id": exhibit_id,
                "name": name.strip(),
                "entity_type": "exhibit",
                "aliases": aliases,
                "source_ids": source_ids,
            }
        )

        inventory = exhibit.get("inventory_number")
        if inventory is None:
            inventory = f"{INTERNAL_PREFIX}{exhibit_id}"
        _require(
            isinstance(inventory, str) and bool(IDENTIFIER.match(inventory)), "content_package_invalid_inventory_number"
        )

        record = {
            "entity_id": exhibit_id,
            "museum_id": resolved_museum,
            "gallery_id": resolved_gallery,
            "inventory_number": inventory,
            "period": period.strip(),
            "materials": _materials(facts),
            "description": _description(exhibit, facts),
            "source_ids": source_ids,
            "facts": facts,
        }
        for key in ("context", "unknowns", "qa_seeds"):
            if exhibit.get(key):
                record[key] = list(exhibit[key])
        converted.append(record)

    return {
        "sources": [sources[sid] for sid in sorted(sources)],
        "entities": entities,
        "exhibits": converted,
        "terms": [],
        "packs": [],
    }


def coverage_report(bundle: dict) -> list[dict]:
    names = {e["entity_id"]: e["name"] for e in bundle["entities"]}
    rows = []
    for record in bundle["exhibits"]:
        result = dimension_coverage(record.get("facts") or {}, record.get("context"))
        rows.append(
            {
                "entity_id": record["entity_id"],
                "name": names[record["entity_id"]],
                "dimensions": result["score"],
                "missing": result["missing_labels"],
                "internal_identifier": record["inventory_number"].startswith(INTERNAL_PREFIX),
            }
        )
    return rows


def internal_identifiers(bundle: dict) -> list[str]:
    """使用了内部占位馆藏号的展品；这些编号不得对外展示或写入正式资料。"""
    return [r["entity_id"] for r in bundle["exhibits"] if r["inventory_number"].startswith(INTERNAL_PREFIX)]


def load_package(path: str | Path, **options) -> dict:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return to_bundle(data, **options)


def _parse_mapping(values: list[str] | None) -> dict[str, str]:
    mapping: dict[str, str] = {}
    for item in values or []:
        _require("=" in item, "content_package_invalid_museum_mapping")
        name, _, identifier = item.partition("=")
        mapping[name.strip()] = identifier.strip()
    return mapping


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="校验内容包并输出知识 bundle（不连数据库）")
    parser.add_argument("--package", required=True, help="内容包 JSON 路径")
    parser.add_argument(
        "--museum-id",
        action="append",
        default=None,
        metavar="馆名=标识",
        help="馆名到内部标识的映射，可重复；名称留空表示默认馆（--museum-id =chnmuseum）",
    )
    parser.add_argument("--gallery-id", default="default")
    parser.add_argument("--out", default=None, help="把 bundle 写到该路径")
    args = parser.parse_args(argv)

    try:
        bundle = load_package(
            args.package,
            museum_ids=_parse_mapping(args.museum_id),
            gallery_id=args.gallery_id,
        )
    except ContentPackageError as exc:
        print(json.dumps({"ok": False, "error": exc.code}, ensure_ascii=False))
        return 1

    report = {
        "ok": True,
        "sources": len(bundle["sources"]),
        "exhibits": len(bundle["exhibits"]),
        "coverage": coverage_report(bundle),
        "internal_identifiers": internal_identifiers(bundle),
    }
    if args.out:
        Path(args.out).write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")
        report["out"] = args.out
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
