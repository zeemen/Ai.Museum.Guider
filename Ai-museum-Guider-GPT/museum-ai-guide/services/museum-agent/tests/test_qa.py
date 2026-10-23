"""观众问答（`28` P0-3）：守卫、三级不知道、grounded 句级回查。

立场与 narrative 一致：**宁可说不知道，不可编造**。全部离线（Stub LLM）。
"""

from __future__ import annotations

import json
from decimal import Decimal

import pytest
from museum_agent.contracts import AgentError, ROOT
from museum_agent.llm_gateway import LlmReply
from museum_agent.narrative import load_prompt
from museum_agent.qa import QA_PROMPT_PATH, QAGenerator

from test_narrative import exhibit


def qa_payload(answer="它通高 133 厘米，是目前已知中国古代最重的青铜器。", answer_type="grounded", refs=None):
    return json.dumps(
        {"answer": answer, "answer_type": answer_type, "fact_refs": refs or ["facts.height_cm", "context[0]"]},
        ensure_ascii=False,
    )


class StubLlm:
    def __init__(self, text: str):
        self.text = text
        self.calls = []

    def generate(self, *, system, prompt, temperature=0.2, max_tokens=2000):
        self.calls.append({"system": system, "prompt": prompt})
        return LlmReply(text=self.text, usage={}, trace={"instance": "stub"})


def ask(text, question="这件鼎有多高？", **kwargs):
    return QAGenerator(StubLlm(text)).ask(exhibit(), question, **kwargs)


# ------------------------------------------------------------- 机械守卫（不进模型）


def test_appraisal_question_never_reaches_model():
    gen = StubLlm(qa_payload())
    doc = QAGenerator(gen).ask(exhibit(), "这件鼎值多少钱？")
    assert gen.calls == []  # 模型没被调用
    assert doc["answer_type"] == "no_appraisal"
    assert "不报价" in doc["answer"]


def test_authentication_question_returns_checkable_basis():
    gen = StubLlm(qa_payload())
    doc = QAGenerator(gen).ask(exhibit(), "这个是不是真的？")
    assert gen.calls == []
    assert doc["answer_type"] == "no_authentication"
    assert "真伪判定不由我来下结论" in doc["answer"]
    assert "腹内壁" in doc["answer"] or "整体铸造" in doc["answer"]  # 依据来自 facts


# ------------------------------------------------------------- 模型拒答（M2 路径）


def test_model_unknown_field_gets_fixed_template():
    doc = ask(qa_payload(answer="", answer_type="unknown_field", refs=[]), question="铸它用了多少工匠？")
    assert doc["answer_type"] == "unknown_field"
    assert doc["answer"] == "这个我这儿没有可靠资料，不敢乱说。"


def test_model_refused_answer_with_text_is_replaced_by_template():
    """模型嘴上说 refused 却顺手编了答案 —— 话术必须换成固定模板。"""
    doc = ask(qa_payload(answer="传说用了三百个工匠。", answer_type="unknown_field", refs=[]))
    assert "三百" not in doc["answer"]
    assert doc["answer"] == "这个我这儿没有可靠资料，不敢乱说。"


def test_invalid_answer_type_rejected():
    with pytest.raises(AgentError, match="qa_invalid_answer_type"):
        ask(qa_payload(answer_type="guess"))


# ------------------------------------------------------------- grounded 回查


def test_grounded_answer_kept_with_citations():
    doc = ask(qa_payload())
    assert doc["answer_type"] == "grounded"
    assert "133" in doc["answer"]
    assert "facts.height_cm" in doc["cited"]


def test_hallucinated_number_drops_sentence_and_downgrades():
    """模型答出证据里没有的数字 → 删句（此例整句全删）→ 降级老实话（不许带错数字出站）。"""
    doc = ask(qa_payload(answer="它通高 150 厘米，非常震撼。"))
    assert "150" not in doc["answer"]
    assert doc["answer_type"] == "unknown_field"


def test_partial_drop_keeps_good_sentences_and_adds_refusal():
    """一半对一半错：好句保留，坏句删除，末尾补老实话 → partial。
    注：不带量纲单位的中文数字（「三千个工匠」）按设计不参与核对（防误删「三个字」），
    那属 P1-2 语义层兜底 —— 本用例用带单位（三吨）的可核对编造。"""
    doc = ask(qa_payload(answer="它通高 133 厘米；有专家说它重达三吨。"))
    assert "133" in doc["answer"]
    assert "三吨" not in doc["answer"]
    assert doc["answer_type"] == "partial"
    assert doc["answer"].endswith("这个我这儿没有可靠资料，不敢乱说。")


def test_all_sentences_dropped_degrades_to_unknown_field():
    doc = ask(qa_payload(answer="据说它用了三千个工匠。"))
    assert doc["answer_type"] == "unknown_field"
    assert "三千" not in doc["answer"]


def test_grounded_numbers_must_match_evidence():
    doc = ask(qa_payload(answer="它重 832.84 千克。", refs=["facts.weight_kg"]))
    assert doc["answer_type"] == "grounded"
    assert "832.84" in doc["answer"]


# ------------------------------------------------------------- 输入校验与契约


def test_empty_question_rejected():
    with pytest.raises(AgentError, match="qa_invalid_question"):
        ask(qa_payload(), question="   ")


def test_history_is_passed_to_model():
    gen = StubLlm(qa_payload())
    QAGenerator(gen).ask(exhibit(), "它有多高？", history=[{"q": "你好", "a": "你好"}])
    payload = json.loads(gen.calls[0]["prompt"])
    assert payload["history"] == [{"q": "你好", "a": "你好"}]


def test_qa_prompt_matches_baseline():
    """运行时副本与基线提示词逐字节一致（以基线为准，再同步过来）。"""
    candidates = [ROOT.parents[i] / "导览讲解基线/prompts/qa-zh.md" for i in range(1, 5)]
    baseline = next((p for p in candidates if p.exists()), None)
    if baseline is not None:
        assert load_prompt(QA_PROMPT_PATH) == baseline.read_text(encoding="utf-8")
    assert QA_PROMPT_PATH.exists()
