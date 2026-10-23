"""讲解生成与句级回查（`28` 号 P0-2）。

这些用例的立场：**宁可删句，不可编造**。所以「模型说了漂亮话但挂不上出处」必须
被判失败，而不是被放过。全部离线 —— LLM 用 Stub，网关用 httpx MockTransport。
"""

from __future__ import annotations

import json
from decimal import Decimal

import httpx
import pytest
from museum_agent.contracts import ROOT, AgentError
from museum_agent.llm_gateway import DEFAULT_INSTANCE, GatewayLLM, LlmReply, llm_from_env
from museum_agent.narrative import (
    PROMPT_PATH,
    NarrativeComposer,
    build_evidence,
    cn_to_int,
    find_exhibit,
    load_package,
    load_prompt,
    numbers_in,
    split_sentences,
)

BASELINE_PACKAGE = ROOT.parents[1] / "导览讲解基线/content/exhibits.json"


def exhibit():
    return {
        "exhibit_id": "houmuwu-ding",
        "name": "后母戊青铜方鼎",
        "aliases": ["司母戊鼎", "后母戊鼎"],
        "museum": "中国国家博物馆",
        "facts": {
            "category": "青铜礼器（炊食器）",
            "period": "商王武丁时期（商后期，约公元前14—前11世纪）",
            "height_cm": 133,
            "mouth_length_cm": 110,
            "weight_kg": 832.84,
            "technique": "器身与四足整体铸造；鼎耳在鼎身铸成后另装范浇铸；所需金属原料超过1000千克",
            "decoration": "以云雷纹为地；耳上一列浮雕式鱼纹；腹部周缘饰饕餮纹",
            "inscription": "腹内壁铸铭「后母戊」，为商王母亲的庙号",
        },
        "context": ["是目前已知中国古代最重的青铜器（832.84 千克，超过 1000 千克原料才能铸成这一件）。"],
        "unknowns": ["确切的铸造工时与工匠人数", "1939 年出土后的完整流转细节"],
        "qa_seeds": ["它值多少钱"],
    }


def draft(sentences):
    """把 (句子, refs) 列表拼成模型应有的 JSON 输出。"""
    script = "".join(text for text, _ in sentences)
    claims = [{"text": text, "fact_refs": refs} for text, refs in sentences]
    return json.dumps(
        {"exhibit_id": "houmuwu-ding", "audience": "general", "script": script, "claims": claims}, ensure_ascii=False
    )


GOOD = [
    ("这是商代后期的青铜方鼎，通高 133 厘米。", ["facts.period", "facts.height_cm"]),
    ("器身和四条腿整体铸成，两只耳朵是后来另装范浇铸的。", ["facts.technique"]),
    ("整件用了八百多公斤青铜，需要超过 1000 千克原料。", ["facts.weight_kg", "facts.technique"]),
    ("鼎腹内壁铸着「后母戊」三个字，是商王母亲的庙号。", ["facts.inscription"]),
]


class StubLlm:
    def __init__(self, text: str):
        self.text = text
        self.calls = []

    def generate(self, *, system, prompt, temperature=0.2, max_tokens=2000):
        self.calls.append({"system": system, "prompt": prompt, "temperature": temperature, "max_tokens": max_tokens})
        return LlmReply(
            text=self.text, usage={"prompt_tokens": 100, "completion_tokens": 200}, trace={"instance": "stub"}
        )


def compose(text, **kwargs):
    return NarrativeComposer(StubLlm(text)).compose(exhibit(), **kwargs)


# ------------------------------------------------------------------ 正常路径


def test_happy_path_keeps_all_sentences_and_reports_metrics():
    result = compose(draft(GOOD)).document

    assert result["schema"] == "museum-narrative/0.1"
    assert result["exhibit_id"] == "houmuwu-ding"
    assert result["script"].startswith("这是商代后期的青铜方鼎")
    assert result["dropped"] == []
    assert len(result["claims"]) == 4
    assert result["metrics"]["char_count"] > 0
    assert result["metrics"]["kept_sentences"] == 4
    # claims 里带着被引证据的实值，便于人工核对
    assert result["claims"][0]["values"]["facts.height_cm"] == 133
    assert result["evidence"]["cited"] == [
        "facts.height_cm",
        "facts.inscription",
        "facts.period",
        "facts.technique",
        "facts.weight_kg",
    ]
    assert result["prompt"]["version"] == "v2"


def test_prompt_is_passed_as_system_and_contains_runtime_conventions():
    llm = StubLlm(draft(GOOD))
    NarrativeComposer(llm).compose(exhibit())
    call = llm.calls[0]
    assert "讲解生成提示词" in call["system"]
    assert "最轻" not in call["system"]  # 未篡改契约文本
    assert "只输出一个 JSON 对象" in call["system"]
    payload = json.loads(call["prompt"])
    assert payload["audience"] == "general"
    assert payload["target_seconds"] == 100
    assert payload["exhibit"]["exhibit_id"] == "houmuwu-ding"


# ------------------------------------------------------------- fail-closed 判定


def test_sentence_without_claim_is_dropped():
    rows = [*GOOD[:3], ("这体现了中华文明的伟大创造力。", [])]
    rows = [r for r in rows if r[1]]
    script = "".join(t for t, _ in rows) + "这体现了中华文明的伟大创造力。"
    body = json.dumps(
        {"script": script, "claims": [{"text": t, "fact_refs": r} for t, r in rows]},
        ensure_ascii=False,
    )
    result = compose(body).document
    assert result["metrics"]["dropped_sentences"] == 1
    assert result["dropped"][0]["reason"] == "unclaimed_sentence"


def test_claim_with_unknown_ref_rejects_whole_draft():
    body = json.dumps(
        {"script": GOOD[0][0], "claims": [{"text": GOOD[0][0], "fact_refs": ["facts.owner"]}]},
        ensure_ascii=False,
    )
    with pytest.raises(AgentError, match="narrative_claim_unknown_ref"):
        compose(body)


def test_claim_citing_unknowns_rejects_whole_draft():
    body = json.dumps(
        {"script": GOOD[0][0], "claims": [{"text": GOOD[0][0], "fact_refs": ["unknowns[0]"]}]},
        ensure_ascii=False,
    )
    with pytest.raises(AgentError, match="narrative_claim_uses_unknown"):
        compose(body)


def test_claim_text_not_in_script_rejects_whole_draft():
    body = json.dumps(
        {"script": GOOD[0][0], "claims": [{"text": "它重达八百多公斤。", "fact_refs": ["facts.weight_kg"]}]},
        ensure_ascii=False,
    )
    with pytest.raises(AgentError, match="narrative_claim_text_mismatch"):
        compose(body)


def test_hallucinated_number_drops_only_that_sentence():
    rows = [
        GOOD[0],
        GOOD[1],
        ("它高 150 厘米，重 900 公斤。", ["facts.height_cm", "facts.weight_kg"]),
        GOOD[2],
        GOOD[3],
    ]
    result = compose(draft(rows)).document
    assert result["metrics"]["dropped_sentences"] == 1
    assert result["dropped"][0]["reason"] == "unverified_number"
    assert "150" not in result["script"]


def test_chinese_numeral_with_unit_is_checked():
    rows = [("它通高一百三十三厘米。", ["facts.height_cm"]), GOOD[1], GOOD[2], GOOD[3]]
    result = compose(draft(rows)).document
    assert result["dropped"] == []

    rows_bad = [("它通高一百五十厘米。", ["facts.height_cm"]), GOOD[1], GOOD[2], GOOD[3]]
    result_bad = compose(draft(rows_bad)).document
    assert result_bad["dropped"][0]["reason"] == "unverified_number"


def test_forbidden_adjective_drops_sentence():
    rows = [GOOD[0], ("这件器物精美绝伦。", ["facts.category"]), GOOD[1], GOOD[2], GOOD[3]]
    result = compose(draft(rows)).document
    assert result["dropped"][0]["reason"] == "forbidden_phrase:精美绝伦"
    assert "精美绝伦" not in result["script"]


def test_guessing_words_are_forbidden():
    rows = [GOOD[0], ("据说是用失蜡法铸的。", ["facts.technique"]), GOOD[1], GOOD[2], GOOD[3]]
    result = compose(draft(rows)).document
    assert result["dropped"][0]["reason"] == "forbidden_phrase:据说"


def test_mentioning_unknown_drops_sentence():
    rows = [GOOD[0], ("铸造工时和工匠人数，现在都说不清。", ["facts.technique"]), GOOD[1], GOOD[2], GOOD[3]]
    result = compose(draft(rows)).document
    assert result["dropped"][0]["reason"] == "mentions_unknown"
    assert "说不清" not in result["script"]


def test_too_many_drops_rejects_draft_instead_of_shipping_rubble():
    rows = [
        GOOD[0],
        ("它高 150 厘米。", ["facts.height_cm"]),
        ("它精美绝伦。", ["facts.category"]),
        ("据说它很重。", ["facts.weight_kg"]),
    ]
    with pytest.raises(AgentError, match="narrative_rejected"):
        compose(draft(rows))


def test_unknown_probe_shared_with_facts_is_not_dropped():
    """2026-10-22 实测回归：unknown「1939 年出土后的完整流转细节」与
    facts.provenance「1939年河南安阳武官村出土」共享「1939」，讲事实的句子不许被误杀。"""
    ex = exhibit()
    ex["facts"]["provenance"] = "1939年河南安阳武官村出土"
    rows = GOOD + [("它1939年出土于河南安阳武官村。", ["facts.provenance"])]
    result = NarrativeComposer(StubLlm(draft(rows))).compose(ex).document
    assert not any(d["reason"] == "mentions_unknown" for d in result["dropped"])
    assert "1939年出土于河南安阳武官村" in result["script"]


def test_generic_reference_in_unknown_is_not_a_leak():
    """2026-10-22 实测回归（第二轮）：unknown「这件洗的具体烧造年份」里的「这件洗」
    是通用指称不是未知内容，含「这件洗」的句子不许被误杀。"""
    ex = exhibit()
    ex["name"] = "汝窑天青釉圆洗"
    ex["facts"]["inscription"] = "外底中心镌刻「乙」字，为清代宫廷品第标记"
    rows = GOOD[:2] + [("外底中心有「乙」字刻痕，这件洗因此有品第标记。", ["facts.inscription"])]
    result = NarrativeComposer(StubLlm(draft(rows))).compose(ex).document
    assert not any(d["reason"] == "mentions_unknown" for d in result["dropped"])


def test_unit_qianke_is_not_parsed_as_cn_numeral():
    """2026-10-23 实测回归（第三轮）：「832.84千克」的「千」是单位不是数词，
    曾被解析成 1000 把正确句子误删（narrative_rejected 未触发但整句被删）。"""
    nums = numbers_in("重832.84千克，站在展柜前，先感受到的是体量。")
    assert Decimal("1000") not in nums
    assert {Decimal("832.84")} == nums
    # 真正带数词的「一千千克」照常参与核对
    assert Decimal("1000") in numbers_in("光金属原料就超过一千克。")


class ScriptedLlm:
    """按次序返回预设稿，用于验证长度重试路径。"""

    def __init__(self, texts):
        self.texts = list(texts)
        self.calls = []

    def generate(self, *, system, prompt, temperature=0.2, max_tokens=2000):
        self.calls.append({"system": system, "prompt": prompt})
        return LlmReply(text=self.texts.pop(0), usage={}, trace={"instance": "stub"})


def test_short_first_draft_triggers_one_retry_with_feedback(monkeypatch):
    """首稿低于下限（MIN_LENGTH_RATIO）→ 带实测字数反馈重试，达标即停。
    （阈值临时放宽到 0.1，使 GOOD 稿能过线 —— 本用例只验证重试机制本身。）"""
    import museum_agent.narrative as narrative_module

    monkeypatch.setattr(narrative_module, "MIN_LENGTH_RATIO", 0.15)
    llm = ScriptedLlm([draft(GOOD[:3]), draft(GOOD)])
    result = NarrativeComposer(llm).compose(exhibit()).document

    assert len(llm.calls) == 2
    assert result["attempts"] == 2
    assert result["metrics"]["kept_sentences"] == 4
    assert "退回重写" not in llm.calls[0]["prompt"]  # 首次调用不带反馈
    assert "退回重写" in llm.calls[1]["prompt"]  # 反馈在 user 消息尾部，含确切缺口
    assert "还差约" in llm.calls[1]["prompt"]
    assert "只输出一个 JSON 对象" in llm.calls[1]["system"]  # system 两次一致


def test_retry_is_capped_at_two_extra_attempts(monkeypatch):
    """最多重试 2 次（共 3 次尝试）—— 达标即停，不无限重试；未达标以最后一次为准。"""
    import museum_agent.narrative as narrative_module

    monkeypatch.setattr(narrative_module, "MIN_LENGTH_RATIO", 0.15)
    llm = ScriptedLlm([draft(GOOD[:3]), draft(GOOD[:3]), draft(GOOD)])
    result = NarrativeComposer(llm).compose(exhibit()).document

    assert len(llm.calls) == 3
    assert result["attempts"] == 3
    assert result["metrics"]["kept_sentences"] == 4
    assert "第 2 次反馈" in llm.calls[2]["prompt"]


def test_empty_script_rejected():
    with pytest.raises(AgentError, match="narrative_empty_response"):
        compose(json.dumps({"script": "   ", "claims": []}))


def test_invalid_json_rejected():
    with pytest.raises(AgentError, match="narrative_invalid_json"):
        compose("模型今天想聊天，不想返回 JSON。")


def test_json_fence_is_tolerated():
    fenced = "```json\n" + draft(GOOD) + "\n```"
    assert compose(fenced).document["metrics"]["kept_sentences"] == 4


def test_audience_and_target_validated():
    with pytest.raises(AgentError, match="narrative_invalid_audience"):
        compose(draft(GOOD), audience="kids")
    with pytest.raises(AgentError, match="narrative_invalid_target_seconds"):
        compose(draft(GOOD), target_seconds=5)


# ------------------------------------------------------------------ 工具与证据


def test_evidence_index_separates_usable_from_forbidden():
    index = build_evidence(exhibit())
    assert index.usable["facts.height_cm"] == 133
    assert index.usable["aliases[1]"] == "后母戊鼎"
    assert index.usable["context[0]"].startswith("是目前已知")
    assert "unknowns[0]" in index.forbidden


def test_evidence_requires_facts():
    with pytest.raises(AgentError, match="narrative_no_facts"):
        build_evidence({"exhibit_id": "x", "name": "无事实"})


def test_sentence_split_and_cn_numbers():
    assert split_sentences("第一句。第二句！第三句") == ["第一句。", "第二句！", "第三句"]
    assert cn_to_int("一百三十三") == 133
    assert cn_to_int("十四") == 14
    assert 133 in numbers_in("它高一百三十三厘米。")
    assert numbers_in("一件器物") == set()  # 无单位的「一」不参与核对


def test_prompt_copy_matches_baseline():
    prompt = load_prompt()
    assert "硬约束（违反即判生成失败）" in prompt
    if BASELINE_PACKAGE.exists():
        baseline = (BASELINE_PACKAGE.parent.parent / "prompts/narrative-zh.md").read_text(encoding="utf-8")
        assert prompt == baseline, "运行时副本与基线提示词漂移了：以基线为准，再同步过来"
    assert PROMPT_PATH.exists()


@pytest.mark.skipif(not BASELINE_PACKAGE.exists(), reason="基线内容包不在本仓库快照内")
def test_real_package_exhibit_lookup_and_evidence():
    package = load_package(BASELINE_PACKAGE)
    item = find_exhibit(package, "后母戊鼎")
    index = build_evidence(item)
    assert index.usable["facts.weight_kg"] == 832.84
    assert len(index.forbidden) == 3


# ------------------------------------------------------------------- 网关客户端


def _client(handler, **kwargs):
    return GatewayLLM("http://127.0.0.1:8099", transport=httpx.MockTransport(handler), **kwargs)


def test_gateway_client_posts_instance_and_returns_text():
    seen = {}

    def handler(request: httpx.Request):
        seen["path"] = request.url.path
        seen["body"] = json.loads(request.content)
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(
            200, json={"text": "讲解稿", "usage": {"completion_tokens": 3}, "trace": {"instance": "deepseek-chat"}}
        )

    reply = _client(handler, token="t").generate(system="s", prompt="p", temperature=0.1, max_tokens=99)
    assert reply.text == "讲解稿"
    assert seen["path"] == "/v1/generate"
    assert seen["body"]["instance"] == DEFAULT_INSTANCE
    assert seen["body"]["temperature"] == 0.1
    assert seen["body"]["max_tokens"] == 99
    assert seen["auth"] == "Bearer t"


@pytest.mark.parametrize(
    "status,code,expected",
    [
        (503, "credential_missing", "llm_credential_missing"),
        (502, "provider_unauthorized", "llm_credential_missing"),
        (504, "transport_timeout", "llm_timeout"),
        (400, "provider_not_found", "llm_instance_not_found"),
        (502, "response_invalid", "llm_invalid_response"),
        (500, "something_new", "llm_unavailable"),
        (401, None, "llm_bridge_unauthorized"),
    ],
)
def test_gateway_client_maps_upstream_codes(status, code, expected):
    def handler(request):
        body = {"error": {"code": code, "message": "x"}} if code else {"error": "no json"}
        return httpx.Response(status, json=body)

    with pytest.raises(AgentError) as exc:
        _client(handler).generate(prompt="p")
    assert exc.value.code == expected


def test_gateway_client_rejects_transport_errors():
    def handler(request):
        raise httpx.ConnectError("connection refused", request=request)

    with pytest.raises(AgentError, match="llm_unavailable"):
        _client(handler).generate(prompt="p")


def test_gateway_client_rejects_invalid_body():
    def handler(request):
        return httpx.Response(200, json={"usage": {}})

    with pytest.raises(AgentError, match="llm_invalid_response"):
        _client(handler).generate(prompt="p")


def test_gateway_url_must_be_plain_http():
    for bad in ("ftp://x/y", "http://user:pw@host/v1", "http://host/v1?x=1"):
        with pytest.raises(ValueError):
            GatewayLLM(bad)


def test_llm_from_env_defaults_to_deepseek_instance():
    llm = llm_from_env({"MODEL_GATEWAY_URL": "http://127.0.0.1:9000"})
    assert llm.instance == "deepseek-chat"
    llm2 = llm_from_env({"GUIDE_LLM_INSTANCE": "deepseek-reasoner", "GUIDE_LLM_TIMEOUT_S": "5"})
    assert llm2.instance == "deepseek-reasoner"
    with pytest.raises(ValueError):
        llm_from_env({"GUIDE_LLM_TIMEOUT_S": "abc"})


# ------------------------------------------------------------- 验收入口（P0-2）


def _write_package(tmp_path):
    pkg = tmp_path / "exhibits.json"
    pkg.write_text(json.dumps({"exhibits": [exhibit()]}, ensure_ascii=False), encoding="utf-8")
    return pkg


def test_acceptance_runner_reports_honest_fail_on_short_draft(tmp_path, monkeypatch):
    """GOOD 稿相对 480 字目标太短：M3/M4 过、长度不过 → 结论 FAIL、退出码 1，如实上报。"""
    import museum_agent.narrative_acceptance as acceptance

    monkeypatch.setattr(acceptance, "llm_from_env", lambda: StubLlm(draft(GOOD)))
    report = tmp_path / "report.json"
    code = acceptance.main(["--package", str(_write_package(tmp_path)), "--out", str(report), "--audiences", "general"])

    data = json.loads(report.read_text(encoding="utf-8"))
    assert data["total_segments"] == 1
    assert data["m3_pass"] == 1
    assert data["m4_pass"] == 1
    assert data["length_pass"] == 0
    assert data["verdict"] == "FAIL"
    assert code == 1
    assert (tmp_path / "houmuwu-ding_general.json").exists()  # 逐段产物落盘


def test_acceptance_runner_passes_when_length_threshold_met(tmp_path, monkeypatch):
    import museum_agent.narrative as narrative_module
    import museum_agent.narrative_acceptance as acceptance

    monkeypatch.setattr(narrative_module, "MIN_LENGTH_RATIO", 0.05)
    monkeypatch.setattr(narrative_module, "LENGTH_TOLERANCE", 1.0)  # GOOD 稿 0.18 也能算过线
    monkeypatch.setattr(acceptance, "llm_from_env", lambda: StubLlm(draft(GOOD)))
    code = acceptance.main(["--package", str(_write_package(tmp_path)), "--audiences", "general"])
    assert code == 0
