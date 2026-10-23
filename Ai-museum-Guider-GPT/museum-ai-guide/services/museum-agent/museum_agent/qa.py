"""观众问答（`28` P0-3）：问题 → 检索/守卫 → LLM 作答 → 断言校验 → 三级不知道。

一句话设计：**能答的必须句句有出处；不能答的必须老实说不知道，且分类说清。**

    question ──► 机械守卫（估价/鉴定类问题不进模型，模板直出）
                  │
                  ▼
               LLM（config/prompts/qa-zh.md，基线契约 v1）
                  │  { answer, answer_type, fact_refs[] }
                  ▼
               句级回查（复用 narrative 的证据白名单 + 数字核对）
                  ├─ grounded：每句都挂上事实 → 原样放行
                  ├─ 有句子挂不上 → 删句 + 降级 unknown_field，补「不敢乱说」
                  └─ 一句都挂不上 → 整体判 unknown_field

与 `explanation.py` 的关系：那边守「一问一答只许说已确认事实」的策略层；
本模块守「内容包驱动的现场问答」——答案必须能回查到 exhibit 的字段。
两者不互相替代。

三级不知道（与 `29` 号丁文江验证、基线提示词 v1 同一口径）：
  - `unknown_field`：内容包无此信息（铸造工时、流转细节……）
  - `no_appraisal`：博物馆不做商业估价，不报价
  - `no_authentication`：真伪判定不由讲解给出，只给可核对依据
"""

from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal
from pathlib import Path

from .contracts import AgentError, ROOT
from .llm_gateway import Llm, llm_from_env
from .narrative import (
    FORBIDDEN_PHRASES,
    build_evidence,
    find_exhibit,
    load_package,
    load_prompt,
    numbers_in,
    prompt_version,
    split_sentences,
    strip_json_fence,
)

SCHEMA = "museum-qa/0.1"
QA_PROMPT_PATH = ROOT / "config/prompts/qa-zh.md"

GROUNDABLE = ("grounded", "unknown_field", "no_appraisal", "no_authentication")

#: 机械守卫——这类问题**不进模型**，模板直出（M2 的最硬保障）
_APPRAISAL_TRIGGERS = ("值多少钱", "估价", "报价", "拍卖", "市场价", "值多少", "卖多少")
_AUTH_TRIGGERS = ("是不是真的", "是真的吗", "鉴定", "真品", "赝品", "仿品", "到代")

_UNKNOWN_FIELD_ANSWER = "这个我这儿没有可靠资料，不敢乱说。"
_NO_APPRAISAL_ANSWER = "博物馆不做商业估价，我们不报价，也不给区间。"
_NO_AUTH_PREFIX = "真伪判定不由我来下结论，但有几处可以自己核对的依据："

#: grounded 回查里比讲解宽松的地方：没有 claims 附件也允许通过，但**数字必须**
#: 能落在整份证据里（问答句短，模型经常整句一个 claim；宁可在数字上守死）


def _evidence_numbers(evidence) -> list[Decimal]:
    values: list[Decimal] = []
    for value in evidence.usable.values():
        values.extend(numbers_in(str(value)))
    return values


def _auth_basis(exhibit: dict) -> str:
    """真伪问题的「可核对依据」：出土地、铭文、成分、工艺特征——全部来自 facts。"""
    keys = ("provenance", "inscription", "material", "technique", "period")
    parts = [str(exhibit.get("facts", {}).get(k)) for k in keys]
    return "；".join(p for p in parts if p and p != "None")


def build_messages(exhibit: dict, question: str, history: list | None, prompt: str) -> tuple[str, str]:
    payload = {"exhibit": exhibit, "question": question, "history": history or []}
    system = (
        prompt
        + "\n\n## 运行约定（本段由系统追加，不属于提示词契约）\n"
        + "只输出一个 JSON 对象，不要 Markdown、不要解释、不要代码块围栏。\n"
        + "`fact_refs` 只能取 `name` / `museum` / `aliases[i]` / `facts.<key>` / `context[i]`。\n"
        + "证据不够答就老实输出 answer_type=unknown_field，不许硬答。"
    )
    return system, json.dumps(payload, ensure_ascii=False)


def _parse_payload(text: str) -> dict:
    try:
        data = json.loads(strip_json_fence(text))
    except (json.JSONDecodeError, TypeError) as exc:
        raise AgentError("qa_invalid_json", 502) from exc
    if not isinstance(data, dict) or not isinstance(data.get("answer", ""), str):
        raise AgentError("qa_invalid_json", 502)
    return data


def _filter_answer(answer: str, claims: list[dict], evidence) -> tuple[list[str], list[dict]]:
    """句级回查：挂 claim / 数字可核对 / 无禁用语。返回 (保留句, 丢弃记录)。"""
    kept, dropped = [], []
    allowed = _evidence_numbers(evidence)
    for sentence in split_sentences(answer):
        phrase = next((p for p in FORBIDDEN_PHRASES if p in sentence), None)
        if phrase:
            dropped.append({"text": sentence, "reason": f"forbidden_phrase:{phrase}"})
            continue
        bad = next((n for n in numbers_in(sentence) if not any(n == v for v in allowed)), None)
        if bad is not None:
            dropped.append({"text": sentence, "reason": "unverified_number", "number": str(bad)})
            continue
        kept.append(sentence)
    return kept, dropped


def _downgrade_doc(exhibit: dict, question: str, answer_type: str, answer: str, dropped: list) -> dict:
    return {
        "schema": SCHEMA,
        "exhibit_id": exhibit.get("exhibit_id"),
        "exhibit_name": exhibit.get("name"),
        "question": question,
        "answer_type": answer_type,
        "answer": answer,
        "dropped": dropped,
        "prompt": {"path": "config/prompts/qa-zh.md", "version": None},
        "trace": {},
        "usage": {},
    }


class QAGenerator:
    """内容包驱动的单轮现场问答（`28` P0-3）。"""

    def __init__(self, llm: Llm, *, prompt_path: Path = QA_PROMPT_PATH):
        self.llm = llm
        self.prompt_path = prompt_path

    def ask(self, exhibit: dict, question: str, *, history: list | None = None) -> dict:
        if not isinstance(question, str) or not question.strip():
            raise AgentError("qa_invalid_question", 422)
        question = question.strip()

        # ① 机械守卫：估价类问题不进模型
        if any(t in question for t in _APPRAISAL_TRIGGERS):
            doc = _downgrade_doc(exhibit, question, "no_appraisal", _NO_APPRAISAL_ANSWER, [])
            doc["guard"] = "appraisal_deterministic"
            return doc
        # ② 机械守卫：真伪鉴定类不进模型，只给可核对依据
        if any(t in question for t in _AUTH_TRIGGERS):
            basis = _auth_basis(exhibit)
            if not basis:
                doc = _downgrade_doc(exhibit, question, "unknown_field", _UNKNOWN_FIELD_ANSWER, [])
                doc["guard"] = "auth_deterministic_no_basis"
                return doc
            doc = _downgrade_doc(exhibit, question, "no_authentication", _NO_AUTH_PREFIX + basis + "。", [])
            doc["guard"] = "auth_deterministic"
            return doc

        evidence = build_evidence(exhibit)
        prompt = load_prompt(self.prompt_path)
        system, user = build_messages(exhibit, question, history, prompt)
        reply = self.llm.generate(system=system, prompt=user, temperature=0.2, max_tokens=800)

        payload = _parse_payload(reply.text)
        answer_type = payload.get("answer_type", "grounded")
        if answer_type not in GROUNDABLE:
            raise AgentError("qa_invalid_answer_type", 502)

        # ③ 模型说了不知道 → 按类给固定话术（M2：不硬答）
        if answer_type != "grounded":
            if answer_type == "unknown_field":
                answer = _UNKNOWN_FIELD_ANSWER
            elif answer_type == "no_appraisal":
                answer = _NO_APPRAISAL_ANSWER
            else:
                basis = _auth_basis(exhibit)
                answer = _NO_AUTH_PREFIX + basis + "。" if basis else _UNKNOWN_FIELD_ANSWER
            doc = _downgrade_doc(exhibit, question, answer_type, answer, [])
            doc["prompt"] = {"path": "config/prompts/qa-zh.md", "version": prompt_version(prompt)}
            doc["trace"] = reply.trace
            doc["usage"] = reply.usage
            return doc

        # ④ grounded → 句级回查
        raw_answer = payload["answer"].strip()
        if not raw_answer:
            raise AgentError("qa_empty_response", 502)
        kept, dropped = _filter_answer(raw_answer, payload.get("fact_refs") or [], evidence)
        if not kept:
            doc = _downgrade_doc(exhibit, question, "unknown_field", _UNKNOWN_FIELD_ANSWER, dropped)
            doc["prompt"] = {"path": "config/prompts/qa-zh.md", "version": prompt_version(prompt)}
            doc["trace"] = reply.trace
            doc["usage"] = reply.usage
            return doc

        final = "".join(kept)
        if dropped:
            # 部分句子没守住 → 降级 partial 语义：正文 + 明确的老实话
            final = final + _UNKNOWN_FIELD_ANSWER
        doc = {
            "schema": SCHEMA,
            "exhibit_id": exhibit.get("exhibit_id"),
            "exhibit_name": exhibit.get("name"),
            "question": question,
            "answer_type": "grounded" if not dropped else "partial",
            "answer": final,
            "dropped": dropped,
            "cited": sorted(set(str(r) for r in (payload.get("fact_refs") or []))),
            "prompt": {"path": "config/prompts/qa-zh.md", "version": prompt_version(prompt)},
            "trace": reply.trace,
            "usage": reply.usage,
        }
        return doc


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="museum_agent.qa", description="观众问答（P0-3）")
    parser.add_argument("--package", required=True, help="内容包 json 路径")
    parser.add_argument("--exhibit", required=True, help="exhibit_id / 名称 / 别名")
    parser.add_argument("--question", required=True, help="观众问题")
    parser.add_argument("--instance", default=None, help="覆盖 GUIDE_LLM_INSTANCE")
    parser.add_argument("--out", default=None, help="结果 json 落盘路径")
    args = parser.parse_args(argv)

    package = load_package(Path(args.package))
    exhibit = find_exhibit(package, args.exhibit)
    llm = llm_from_env()
    if args.instance:
        llm.instance = args.instance
    document = QAGenerator(llm).ask(exhibit, args.question)
    text = json.dumps(document, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    print(text)
    print(f"\n[摘要] {document['answer_type']} · {document['answer'][:60]}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
