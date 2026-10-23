from __future__ import annotations

import copy
import json

import pytest
from museum_knowledge.content_package import (
    ContentPackageError,
    coverage_report,
    dimension_coverage,
    internal_identifiers,
    source_id_for,
    to_bundle,
)
from museum_knowledge.contracts import ROOT, KnowledgeError, validate
from museum_knowledge.database import make_engine, migrate
from museum_knowledge.gateway import KnowledgeGateway
from museum_tool_gateway.gateway import Principal

CURATOR = Principal(
    "curator-test", frozenset({"knowledge.read", "knowledge.write", "knowledge.ingest", "knowledge.retrieve"})
)
GUIDE = Principal("guide-test", frozenset({"knowledge.read"}))

#: 真实内容包（`28` 号文档的基线演示），不在本服务内，缺目录时跳过。
PACKAGE = ROOT.parents[1] / "导览讲解基线/content/exhibits.json"
MUSEUMS = {"中国国家博物馆": "chnmuseum", "故宫博物院": "ggmuseum"}


def package() -> dict:
    return json.loads(PACKAGE.read_text(encoding="utf-8"))


def synthetic() -> dict:
    return {
        "schema": "guide-baseline-content/1.0",
        "exhibits": [
            {
                "exhibit_id": "synthetic-vase",
                "name": "合成陶瓶",
                "museum": "合成馆",
                "facts": {"category": "陶器", "period": "汉代", "material": "红陶", "height_cm": 31.5},
                "context": ["用于测试的合成展品，不是真实馆藏。"],
                "unknowns": ["烧成温度"],
                "qa_seeds": ["它多高"],
                "sources": ["https://example.org/synthetic-vase"],
            }
        ],
    }


@pytest.fixture
def engine(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'knowledge.db'}")
    migrate(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def gateway(engine):
    return KnowledgeGateway(engine)


@pytest.mark.skipif(not PACKAGE.exists(), reason="基线内容包不在本仓库快照内")
def test_real_content_package_converts_and_passes_contracts():
    bundle = to_bundle(package(), museum_ids=MUSEUMS)
    validate("bundle", bundle)
    for collection in ("sources", "entities", "exhibits"):
        kind = {"sources": "source", "entities": "entity", "exhibits": "exhibit"}[collection]
        for record in bundle[collection]:
            validate(kind, record)
    assert [e["entity_id"] for e in bundle["exhibits"]] == [
        "houmuwu-ding",
        "drumming-storyteller",
        "ru-ware-brush-washer",
    ]
    # 数值事实必须保持数值类型，不能被转成字符串
    assert bundle["exhibits"][0]["facts"]["weight_kg"] == 832.84
    assert bundle["exhibits"][0]["museum_id"] == "chnmuseum"
    assert bundle["exhibits"][2]["museum_id"] == "ggmuseum"


@pytest.mark.skipif(not PACKAGE.exists(), reason="基线内容包不在本仓库快照内")
def test_real_package_coverage_exposes_content_gaps():
    bundle = to_bundle(package(), museum_ids=MUSEUMS)
    rows = {row["entity_id"]: row for row in coverage_report(bundle)}
    assert rows["houmuwu-ding"]["dimensions"] == "9/12"
    # 缺口必须如实暴露，而不是被默认值补齐
    assert "学术争议" in rows["houmuwu-ding"]["missing"]
    assert "综合概述" in rows["houmuwu-ding"]["missing"]
    assert all(row["internal_identifier"] for row in rows.values())
    assert internal_identifiers(bundle) == ["houmuwu-ding", "drumming-storyteller", "ru-ware-brush-washer"]


@pytest.mark.skipif(not PACKAGE.exists(), reason="基线内容包不在本仓库快照内")
def test_real_bundle_imports_and_alias_resolves(gateway):
    bundle = to_bundle(package(), museum_ids=MUSEUMS)
    expected = len(bundle["sources"]) + len(bundle["entities"]) + len(bundle["exhibits"])
    assert gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)["inserted"] == expected
    assert len(gateway.execute("exhibit.list", {"limit": 50}, GUIDE)) == 3
    resolved = gateway.execute("alias.resolve", {"label": "司母戊鼎", "museum_id": "chnmuseum"}, GUIDE)
    assert resolved == {"status": "resolved", "entity_ids": ["houmuwu-ding"]}
    stored = gateway.execute("exhibit.get", {"identifier": "houmuwu-ding"}, GUIDE)
    assert stored["facts"]["period"].startswith("商王武丁时期")
    assert stored["context"] and stored["unknowns"]
    # 重复导入同一内容包必须幂等，不能产生第二份
    assert gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)["inserted"] == 0


def test_coverage_counts_dimension_suffixes_and_context():
    facts = {"period": "汉代", "material": "红陶", "height_cm": 31, "weight_kg": 2.4}
    result = dimension_coverage(facts, ["背景资料"])
    assert set(result["covered"]) >= {"period", "material", "size", "background"}
    assert "relation" in result["missing"]


def test_source_ids_are_deterministic_and_shared():
    data = synthetic()
    data["exhibits"].append(
        {
            **copy.deepcopy(data["exhibits"][0]),
            "exhibit_id": "synthetic-jar",
            "name": "合成罐",
        }
    )
    bundle = to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})
    assert len(bundle["sources"]) == 1
    assert bundle["sources"][0]["source_id"] == source_id_for("https://example.org/synthetic-vase")
    assert bundle["sources"][0]["authority"] == "A2"
    assert bundle["sources"][0]["review_status"] == "draft"


def test_missing_sources_is_rejected():
    data = synthetic()
    data["exhibits"][0].pop("sources")
    with pytest.raises(ContentPackageError, match="content_package_missing_sources"):
        to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})


def test_missing_period_is_rejected():
    data = synthetic()
    data["exhibits"][0]["facts"].pop("period")
    with pytest.raises(ContentPackageError, match="content_package_missing_period"):
        to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})


def test_missing_material_is_rejected():
    data = synthetic()
    data["exhibits"][0]["facts"].pop("material")
    with pytest.raises(ContentPackageError, match="content_package_missing_material"):
        to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})


def test_unknown_field_is_rejected():
    data = synthetic()
    data["exhibits"][0]["fact"] = {"period": "汉代"}
    with pytest.raises(ContentPackageError, match="content_package_unknown_field:fact"):
        to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})


def test_duplicate_exhibit_id_is_rejected():
    data = synthetic()
    data["exhibits"].append(copy.deepcopy(data["exhibits"][0]))
    with pytest.raises(ContentPackageError, match="content_package_duplicate_exhibit_id"):
        to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})


def test_missing_museum_identity_is_rejected():
    with pytest.raises(ContentPackageError, match="content_package_missing_museum_id"):
        to_bundle(synthetic())


def test_explicit_inventory_number_is_preserved():
    data = synthetic()
    data["exhibits"][0]["inventory_number"] = "A-0001"
    bundle = to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})
    assert bundle["exhibits"][0]["inventory_number"] == "A-0001"
    assert internal_identifiers(bundle) == []


def test_exhibit_schema_rejects_bad_fact_keys():
    data = synthetic()
    data["exhibits"][0]["facts"]["Height CM"] = 31.5
    bundle = to_bundle(data, museum_ids={"合成馆": "synthetic-museum"})
    with pytest.raises(KnowledgeError, match="invalid_contract"):
        validate("exhibit", bundle["exhibits"][0])
