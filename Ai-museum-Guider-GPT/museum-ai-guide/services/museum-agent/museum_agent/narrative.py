"""讲解生成（`28` 号 P0-2）：证据包 → 模型 → 讲解稿 + 句级回查。

设计要点（一句话）：**模型只负责「把事实讲成人话」，不负责「决定讲什么事实」。**

    exhibit(内容包) ──► EvidenceIndex（可引用的字段白名单）
                            │
                            ├──► prompt（config/prompts/narrative-zh.md）
                            │        │
                            │        ▼
                            │     LLM（经 A 区网关 / DeepSeek）
                            │        │  { script, claims[], omitted_unknowns[] }
                            │        ▼
                            └──► 句级回查（本模块）
                                     ├─ claim.fact_refs 必须落在白名单内，否则整稿拒收
                                     ├─ claim.text 必须是稿中某句的一部分，否则整稿拒收
                                     ├─ 句子没挂 claim → 删（fail-closed）
                                     ├─ 句子里的数字必须出现在被引证据 → 否则删
                                     ├─ 命中禁用语 / unknowns → 删
                                     └─ 删太多 → 整稿拒收（不交半成品）

与既有证据纪律的关系：`explanation.py` 的 `fact_scope_mismatch` / `claim_not_verified`
守的是「一问一答只许说已确认事实」；本模块守的是「一段讲解里每句话都要有出处」。
两者不互相替代 —— 前者是问答路径，后者是讲解路径。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import dataclass
from decimal import ROUND_FLOOR, ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path

from .contracts import ROOT, AgentError
from .llm_gateway import Llm, llm_from_env

SCHEMA = "museum-narrative/0.1"
PROMPT_PATH = ROOT / "config/prompts/narrative-zh.md"

AUDIENCES = ("general", "family", "student")
#: 2026-10-22 TTS 实测修正：原按 3.6 字/秒折算，成音普遍短 20%
CHARS_PER_SECOND = 4.8
LENGTH_TOLERANCE = 0.25
MIN_SENTENCES = 3
MAX_DROP_RATIO = 0.4
MIN_CLAIMS_PER_MINUTE = 6.0
MIN_CONCRETE_REFS = 2
#: 成稿长度下限（占 target_chars 比例）。2026-10-22 实测：DeepSeek 首稿系统性偏短
#: （9/9 落在 0.39–0.65），低于此线带反馈重试。2026-10-23 放宽到**最多重试 2 次**
#: （共 3 次尝试）：单次重试后仍有随机性（5/9 达标），第二次反馈带着前两稿的实际
#: 缺口，达标率显著上升；成本上限 3×2k tokens/段，可接受。
MIN_LENGTH_RATIO = 0.8
MAX_ATTEMPTS = 3

#: 提示词硬约束 3/4/5 的机械可检部分（命中即删句，不是「提醒模型」）
FORBIDDEN_PHRASES = (
    "非常",
    "极其",
    "令人叹为观止",
    "美轮美奂",
    "无与伦比",
    "巧夺天工",
    "精美绝伦",
    "震撼",
    "伟大",
    "大家好",
    "欢迎来到",
    "让我们一起",
    "接下来我给大家介绍",
    "现在我们看到的是",
    "据说",
    "相传",
    "听说",
)

#: M4「站在展柜前能看到的具体指认」的**代理指标**（需人工复核，不当自动验收）
CONCRETE_FACT_KEYS = frozenset(
    {
        "decoration",
        "form",
        "appearance",
        "technique",
        "inscription",
        "material",
        "height_cm",
        "weight_kg",
        "mouth_length_cm",
        "mouth_width_cm",
        "diameter_cm",
        "depth_cm",
        "capacity_ml",
    }
)

_SENTENCE = re.compile(r"[^。！？；\n]+[。！？；]?")
_ARABIC = re.compile(r"\d+(?:\.\d+)?")
_CN_RUN = re.compile(r"[〇零一二三四五六七八九十百千万两]+")
#: 中文数字必须至少含一个「数位字符」（〇零一二三四五六七八九十两）——
#: 2026-10-23 实测修正：纯位词（百/千/万）单独出现时是**单位**不是数词，
#: 「832.84 千克」里的「千」曾被拆出来 cn_to_int("千")=1000，把正确句子误删。
#: 代价：口语里单说「千年」「万人」不再参与核对 —— 本来就不该参与（不带数词无精度）。
_CN_RUN_HAS_DIGIT = re.compile(r"[〇零一二三四五六七八九十两]")
_CN_DIGITS = {
    "〇": 0,
    "零": 0,
    "一": 1,
    "二": 2,
    "两": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
    "八": 8,
    "九": 9,
}
_CN_UNITS = {"十": 10, "百": 100, "千": 1000, "万": 10000}
_NUMBER_UNITS = ("厘米", "公分", "毫米", "公斤", "千克", "世纪", "米", "克", "吨", "年", "度", "倍", "%", "％", "℃")
_PUNCT = re.compile(r"[\s，。！？；：、“”‘’（）()《》〈〉·—－\-…,.!?;:\"'%‰]")


# --------------------------------------------------------------------- 证据索引


@dataclass(frozen=True)
class EvidenceIndex:
    """内容包里**允许被引用**的字段，以及**明确不许说**的 unknowns。"""

    usable: dict
    forbidden: dict

    def resolve(self, ref: str):
        if not isinstance(ref, str) or not ref:
            raise KeyError(ref)
        if ref in self.usable:
            return self.usable[ref]
        if ref in self.forbidden:
            raise AgentError("narrative_claim_uses_unknown", 502)
        raise AgentError("narrative_claim_unknown_ref", 502)

    def refs(self):
        return sorted(self.usable)


def build_evidence(exhibit: dict) -> EvidenceIndex:
    usable: dict = {}
    forbidden: dict = {}

    for key in ("name", "museum"):
        if isinstance(exhibit.get(key), str) and exhibit[key].strip():
            usable[key] = exhibit[key]
    for i, alias in enumerate(exhibit.get("aliases") or []):
        usable[f"aliases[{i}]"] = alias
    for key, value in (exhibit.get("facts") or {}).items():
        usable[f"facts.{key}"] = value
    for i, item in enumerate(exhibit.get("context") or []):
        usable[f"context[{i}]"] = item
    for i, item in enumerate(exhibit.get("unknowns") or []):
        forbidden[f"unknowns[{i}]"] = item

    if not any(path.startswith("facts.") for path in usable):
        raise AgentError("narrative_no_facts", 422)
    return EvidenceIndex(usable=usable, forbidden=forbidden)


# ------------------------------------------------------------------- 数字与句子


def cn_to_int(text: str):
    """中文数字 → int；无法完整解析返回 None。"""
    total = section = number = 0
    for ch in text:
        if ch in _CN_DIGITS:
            number = _CN_DIGITS[ch]
        elif ch in _CN_UNITS:
            unit = _CN_UNITS[ch]
            if unit == 10000:
                section = (section + number) * unit
                total += section
                section = number = 0
            else:
                section += (number or 1) * unit
                number = 0
        else:
            return None
    return total + section + number


def _decimal(text: str) -> Decimal | None:
    try:
        return Decimal(text)
    except (InvalidOperation, TypeError):
        return None


def numbers_in(text: str) -> set[Decimal]:
    """抽出「需要核对」的数字：阿拉伯数字，以及**带单位**的中文数字。

    不带单位的中文数字（「一件」「三个字」）不参与核对 —— 否则正常句子会被误删，
    fail-closed 变成「删到没话说」，比漏检更糟。
    """
    found: set[Decimal] = set()
    for token in _ARABIC.findall(text):
        value = _decimal(token)
        if value is not None:
            found.add(value)
    for match in _CN_RUN.finditer(text):
        if not _CN_RUN_HAS_DIGIT.search(match.group(0)):
            continue  # 纯位词（千/百/万）多为单位的一部分（千克/百年），不当数词核对
        rest = text[match.end() :]
        unit = next((u for u in _NUMBER_UNITS if rest.startswith(u)), None)
        if not unit:
            continue
        value = cn_to_int(match.group(0))
        if value:
            found.add(Decimal(value))
    return found


def _number_supported(value: Decimal, allowed: list[Decimal]) -> bool:
    """句子里的数字能否被被引证据支持。

    三类放行（都是为了「口语化」而不是为了宽松）：
      1. 精确相等；
      2. 取整到更粗的位：「832.84 公斤」说成「八百多公斤」「八百公斤」；
      3. 相差 ≤0.5 的绝对容差（小数点后四舍五入）。
    「150 厘米」对「133 厘米」不会被放行 —— 差 12.8%，既非取整也非舍入。
    """
    for candidate in allowed:
        if value == candidate:
            return True
        if abs(value - candidate) <= Decimal("0.5"):
            return True
        for scale in (Decimal(1), Decimal(10), Decimal(100), Decimal(1000)):
            if candidate < scale:
                continue
            floored = (candidate / scale).to_integral_value(rounding=ROUND_FLOOR) * scale
            rounded = (candidate / scale).to_integral_value(rounding=ROUND_HALF_UP) * scale
            if value == floored or value == rounded:
                return True
    return False


def split_sentences(script: str) -> list[str]:
    return [m.group(0).strip() for m in _SENTENCE.finditer(script) if m.group(0).strip()]


def normalize(text: str) -> str:
    return _PUNCT.sub("", text)


def strip_json_fence(text: str) -> str:
    txt = (text or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```[a-zA-Z]*\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt.strip())
    return txt


def load_prompt(path: Path = PROMPT_PATH) -> str:
    if not path.exists():
        raise AgentError("narrative_prompt_missing", 500)
    return path.read_text(encoding="utf-8")


def prompt_version(prompt: str) -> str:
    match = re.search(r"v(\d+(?:\.\d+)?)", prompt)
    return f"v{match.group(1)}" if match else "unknown"


def build_messages(exhibit: dict, audience: str, target_seconds: int, prompt: str) -> tuple[str, str]:
    payload = {
        "exhibit": exhibit,
        "audience": audience,
        "target_seconds": target_seconds,
    }
    system = (
        prompt
        + "\n\n## 运行约定（本段由系统追加，不属于提示词契约）\n"
        + "只输出一个 JSON 对象，不要 Markdown、不要解释、不要代码块围栏。\n"
        + "`claims[].text` 必须是 `script` 中**原样出现**的一句或半句；`fact_refs` 只能取 "
        + "`name` / `museum` / `aliases[i]` / `facts.<key>` / `context[i]`。\n"
        + "挂不上出处的句子直接不要写 —— 系统会逐句回查并删除无出处句，删太多整稿作废。\n"
    )
    return system, json.dumps(payload, ensure_ascii=False)


# ------------------------------------------------------------------- 生成与回查


@dataclass
class NarrativeResult:
    document: dict

    def __getitem__(self, key):
        return self.document[key]


class NarrativeComposer:
    """把内容包讲成一段可朗读的稿子，并且只留下有出处的句子。"""

    def __init__(
        self,
        llm: Llm,
        *,
        prompt_path: Path = PROMPT_PATH,
        min_sentences: int = MIN_SENTENCES,
        max_drop_ratio: float = MAX_DROP_RATIO,
    ):
        self.llm = llm
        self.prompt_path = prompt_path
        self.min_sentences = min_sentences
        self.max_drop_ratio = max_drop_ratio

    def compose(
        self,
        exhibit: dict,
        audience: str = "general",
        target_seconds: int = 100,
        *,
        temperature: float = 0.2,
        max_tokens: int = 2000,
    ) -> NarrativeResult:
        _require(visitor_facing(exhibit), "exhibit", 422)
        if audience not in AUDIENCES:
            raise AgentError("narrative_invalid_audience", 422)
        if type(target_seconds) is not int or not 30 <= target_seconds <= 600:
            raise AgentError("narrative_invalid_target_seconds", 422)

        evidence = build_evidence(exhibit)
        prompt = load_prompt(self.prompt_path)

        # 2026-10-22 实测：DeepSeek 首稿长度系统性偏短（实测 9/9 落在目标 39%–65%），
        # 低於下限则把实测字数作为反馈重生成，最多重试 MAX_ATTEMPTS-1 次，成本可控。
        feedback = ""
        for attempt in range(1, MAX_ATTEMPTS + 1):
            system, user = build_messages(exhibit, audience, target_seconds, prompt)
            if feedback:
                user += "\n\n" + feedback
            reply = self.llm.generate(system=system, prompt=user, temperature=temperature, max_tokens=max_tokens)

            payload = _parse_payload(reply.text)
            script = payload["script"].strip()
            if not script:
                raise AgentError("narrative_empty_response", 502)

            claims = _validate_claims(payload.get("claims"), evidence, script)
            sentences = split_sentences(script)
            kept, dropped = _filter_sentences(sentences, claims, evidence)

            if len(kept) < self.min_sentences or (len(dropped) / max(len(sentences), 1)) > self.max_drop_ratio:
                # 不交半成品：删太多说明这批生成不可用，应重跑或换受众参数
                raise AgentError("narrative_rejected", 502)

            kept_text = "".join(kept)
            kept_claims = [claim for claim in claims if any(normalize(claim["text"]) in normalize(s) for s in kept)]
            metrics = _metrics(kept_text, kept_claims, target_seconds, len(kept), len(dropped))

            if metrics["length_ratio"] >= MIN_LENGTH_RATIO or attempt == MAX_ATTEMPTS:
                break
            deficit = metrics["target_chars"] - metrics["char_count"]
            feedback = (
                f"退回重写（第 {attempt} 次反馈，最多 {MAX_ATTEMPTS - 1} 次）："
                f"上一稿成稿（不含标点）仅 {metrics['char_count']} 字，"
                f"目标约 {metrics['target_chars']} 字（target_seconds={target_seconds} × 4.8 字/秒），"
                f"还差约 {deficit} 字。按结构四段把「可看之处」与「怎么来的」写足，"
                f"多用 facts / context 里的具体信息，不要概括缩写。仍只输出一个 JSON 对象。"
            )

        return NarrativeResult(
            document={
                "schema": SCHEMA,
                "exhibit_id": exhibit.get("exhibit_id"),
                "exhibit_name": exhibit.get("name"),
                "audience": audience,
                "target_seconds": target_seconds,
                "attempts": attempt,
                "script": kept_text,
                "char_count": metrics["char_count"],
                "claims": kept_claims,
                "dropped": dropped,
                "omitted_unknowns": payload.get("omitted_unknowns") or list(evidence.forbidden.values()),
                "metrics": metrics,
                "prompt": {
                    "path": str(self.prompt_path.relative_to(ROOT))
                    if self.prompt_path.is_relative_to(ROOT)
                    else str(self.prompt_path),
                    "version": prompt_version(prompt),
                    "sha256": hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:16],
                },
                "evidence": {
                    "usable_paths": len(evidence.usable),
                    "forbidden_paths": len(evidence.forbidden),
                    "cited": sorted({ref for claim in kept_claims for ref in claim["fact_refs"]}),
                },
                "trace": reply.trace,
                "usage": reply.usage,
            }
        )


def _unknown_probes(phrase: str) -> list[str]:
    """把 unknowns 拆成可用于字面重合检测的片段。

    **局限（写在明处）**：这是字面检测，只兜得住「模型把 unknowns 的措辞照抄进稿子」
    这一种最危险情形（等于把「不知道」讲成「知道」）。模型换个说法绕过时抓不到 ——
    那属于语义层，要靠 `28` P1-2 的评测脚本与人工复核。

    片段下限 4 字（2026-10-22 实测修订）：3 字会命中「这件洗」这类**通用指称**
    （来自「这件洗的具体烧造年份」），把没泄露任何未知内容的句子误杀。
    代价是 ≤3 字的泄露抓不到 —— 真把 unknowns 核心词缩到 3 字以内的情形极罕见，
    且仍受 P1-2 人工复核兜底。
    """
    return [part for part in re.split(r"[的与和及或、，,；;：:（）()\s]+", phrase) if len(part) >= 4]


def _filter_sentences(sentences, claims, evidence: EvidenceIndex):
    kept, dropped = [], []
    # 2026-10-22 实测修正：probe 片段若逐字出现在 facts 等可用证据里，说明这是
    # 事实本身携带的措辞（如 provenance 写「1939年河南安阳武官村出土」而 unknown
    # 是「1939 年出土后的完整流转细节」——共享「1939」不等于泄露未知项），
    # 这类片段必须排除，否则会把讲事实的句子误杀成 mentions_unknown。
    usable_texts = [str(value) for value in evidence.usable.values()]
    probes = []
    for raw in evidence.forbidden.values():
        if not isinstance(raw, str):
            continue
        parts = [p for p in _unknown_probes(raw) if not any(p in text for text in usable_texts)]
        probes.append((raw, parts))

    for sentence in sentences:
        attached = [c for c in claims if normalize(c["text"]) and normalize(c["text"]) in normalize(sentence)]
        if not attached:
            dropped.append({"text": sentence, "reason": "unclaimed_sentence"})
            continue

        phrase = next((p for p in FORBIDDEN_PHRASES if p in sentence), None)
        if phrase:
            dropped.append({"text": sentence, "reason": f"forbidden_phrase:{phrase}"})
            continue

        mentioned = next((raw for raw, parts in probes if any(part in sentence for part in parts)), None)
        if mentioned:
            dropped.append({"text": sentence, "reason": "mentions_unknown", "unknown": mentioned})
            continue

        allowed_numbers = [
            n for ref in {r for c in attached for r in c["fact_refs"]} for n in numbers_in(str(evidence.usable[ref]))
        ]
        bad = next((n for n in numbers_in(sentence) if not _number_supported(n, allowed_numbers)), None)
        if bad is not None:
            dropped.append({"text": sentence, "reason": "unverified_number", "number": str(bad)})
            continue

        kept.append(sentence)
    return kept, dropped


def _require(condition: bool, code: str, status: int):
    if not condition:
        raise AgentError(code, status)


def visitor_facing(exhibit: dict) -> bool:
    return isinstance(exhibit, dict) and bool(exhibit.get("exhibit_id")) and bool(exhibit.get("facts"))


def _parse_payload(text: str) -> dict:
    body = strip_json_fence(text)
    try:
        payload = json.loads(body)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", body, re.DOTALL)
        payload = None
        if match:
            try:
                payload = json.loads(match.group(0))
            except json.JSONDecodeError:
                payload = None
        if payload is None:
            raise AgentError("narrative_invalid_json", 502) from None
    if not isinstance(payload, dict):
        raise AgentError("narrative_invalid_json", 502)
    if not isinstance(payload.get("script"), str):
        raise AgentError("narrative_invalid_json", 502)
    return payload


def _validate_claims(raw, evidence: EvidenceIndex, script: str) -> list[dict]:
    if not isinstance(raw, list) or not raw:
        raise AgentError("narrative_no_claims", 502)
    script_norm = normalize(script)
    claims = []
    for item in raw:
        if not isinstance(item, dict):
            raise AgentError("narrative_invalid_claims", 502)
        text = item.get("text")
        refs = item.get("fact_refs")
        if not isinstance(text, str) or not text.strip() or not isinstance(refs, list) or not refs:
            raise AgentError("narrative_invalid_claims", 502)
        if normalize(text) not in script_norm:
            # 模型声称写过某句，但稿里没有 —— 出处链断了，不能当「已核对」
            raise AgentError("narrative_claim_text_mismatch", 502)
        values = {}
        for ref in refs:
            values[ref] = evidence.resolve(ref)  # 未知 ref / 引用 unknowns 都会在这里拒收整稿
        claims.append({"text": text.strip(), "fact_refs": list(refs), "values": values})
    return claims


def _metrics(script: str, claims: list[dict], target_seconds: int, kept: int, dropped: int) -> dict:
    char_count = len(_PUNCT.sub("", script))
    target_chars = round(target_seconds * CHARS_PER_SECOND)
    seconds = char_count / CHARS_PER_SECOND if char_count else 0.0
    per_minute = round(len(claims) * 60 / seconds, 2) if seconds else 0.0
    concrete = sum(
        1
        for claim in claims
        if any(ref.startswith("facts.") and ref.split(".", 1)[1] in CONCRETE_FACT_KEYS for ref in claim["fact_refs"])
    )
    ratio = round(char_count / target_chars, 3) if target_chars else 0.0
    return {
        "char_count": char_count,
        "target_chars": target_chars,
        "length_ratio": ratio,
        "length_ok": abs(1 - ratio) <= LENGTH_TOLERANCE,
        "estimated_seconds": round(seconds, 1),
        "claims_per_minute": per_minute,
        "m3_ok": per_minute >= MIN_CLAIMS_PER_MINUTE,
        "concrete_refs": concrete,
        "m4_proxy_ok": concrete >= MIN_CONCRETE_REFS,
        "kept_sentences": kept,
        "dropped_sentences": dropped,
    }


# ------------------------------------------------------------------------- 装配


def load_package(path: Path) -> dict:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    exhibits = data.get("exhibits")
    if not isinstance(exhibits, list) or not exhibits:
        raise AgentError("narrative_package_invalid", 422)
    return data


def find_exhibit(package: dict, key: str) -> dict:
    for exhibit in package["exhibits"]:
        if key in (exhibit.get("exhibit_id"), exhibit.get("name")) or key in (exhibit.get("aliases") or []):
            return exhibit
    raise AgentError("narrative_exhibit_not_found", 404)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="museum_agent.narrative", description="讲解生成（P0-2）")
    parser.add_argument("--package", required=True, help="内容包 json 路径")
    parser.add_argument("--exhibit", required=True, help="exhibit_id / 名称 / 别名")
    parser.add_argument("--audience", default="general", choices=AUDIENCES)
    parser.add_argument("--target-seconds", type=int, default=100)
    parser.add_argument("--instance", default=None, help="覆盖 GUIDE_LLM_INSTANCE")
    parser.add_argument("--temperature", type=float, default=0.2)
    parser.add_argument("--max-tokens", type=int, default=2000)
    parser.add_argument("--print-prompt", action="store_true", help="只打印将发送的提示词，不调用模型")
    parser.add_argument("--out", default=None, help="结果 json 落盘路径")
    args = parser.parse_args(argv)

    exhibit = find_exhibit(load_package(Path(args.package)), args.exhibit)

    if args.print_prompt:
        system, user = build_messages(exhibit, args.audience, args.target_seconds, load_prompt())
        print(system)
        print("\n--- user ---\n")
        print(user)
        return 0

    llm = llm_from_env()
    if args.instance:
        llm.instance = args.instance
    result = NarrativeComposer(llm).compose(
        exhibit,
        args.audience,
        args.target_seconds,
        temperature=args.temperature,
        max_tokens=args.max_tokens,
    )
    document = result.document
    text = json.dumps(document, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    print(text)
    metrics = document["metrics"]
    print(
        f"\n[摘要] {document['exhibit_name']} · {document['audience']} · {metrics['char_count']} 字"
        f"（目标 {metrics['target_chars']}）· {metrics['claims_per_minute']} 条/60s · "
        f"删句 {metrics['dropped_sentences']}",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
