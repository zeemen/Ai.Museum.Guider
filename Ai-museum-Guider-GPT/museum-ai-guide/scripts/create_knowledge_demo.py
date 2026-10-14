"""Synthetic fixtures only; never represent real museum exhibits or facts."""

import json
from pathlib import Path

source = {
    "source_id": "demo-source",
    "title": "虚构开发演示资料（非真实馆藏）",
    "source_type": "demo",
    "authority": "A7",
    "citation": "本仓库演示夹具，不可用于事实问答",
    "rights": "仅供本地开发演示",
    "review_status": "approved",
    "version": 1,
}
bundle = {"sources": [source], "entities": [], "exhibits": [], "terms": [], "packs": []}
for index in range(1, 31):
    identifier = f"demo-exhibit-{index:02d}"
    bundle["entities"].append(
        {
            "entity_id": identifier,
            "name": f"演示展品{index:02d}（非馆藏）",
            "entity_type": "exhibit",
            "aliases": [f"样品{index:02d}", "演示器物"],
            "source_ids": ["demo-source"],
        }
    )
    bundle["exhibits"].append(
        {
            "entity_id": identifier,
            "museum_id": "demo-museum",
            "gallery_id": "demo-gallery",
            "inventory_number": f"DEMO-{index:02d}",
            "period": "演示信息，未作年代认定",
            "materials": ["演示材料"],
            "description": "仅用于测试导入、别名和短讲解，不是馆藏事实。",
            "source_ids": ["demo-source"],
        }
    )
    if index <= 10:
        bundle["packs"].append(
            {
                "pack_id": f"demo-pack-{index:02d}",
                "entity_id": identifier,
                "language": "zh-CN",
                "version": 1,
                "identity_short": "这是虚构的开发演示展品，不是真实馆藏。",
                "explanation_15s": "这件演示展品用于检查讲解链路。这里没有真实年代和出土地点的信息。",
                "explanation_45s": "这是一条用于测试数字馆员讲解流程的演示内容。您可以检查回答、字幕和后续提问的交互。所有名称和编号均为开发夹具，不能据此推断真实文物的年代、材料或历史背景。",
                "pronunciation": {"展品": "zhǎn pǐn"},
                "asr_aliases": [f"样品{index:02d}"],
                "source_ids": ["demo-source"],
                "review_status": "approved",
            }
        )
bundle["terms"] = [
    {
        "term_id": "demo-term",
        "canonical": "演示术语",
        "aliases": ["示例术语"],
        "pronunciation": "yǎn shì shù yǔ",
        "definition": "本条仅用于测试术语注册，不属于博物馆术语解释。",
        "source_ids": ["demo-source"],
    }
]
(Path(__file__).resolve().parents[1] / "tests/fixtures/knowledge/demo-bundle.json").write_text(
    json.dumps(bundle, ensure_ascii=False, indent=2) + "\n"
)
