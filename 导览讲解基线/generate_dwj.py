# -*- coding: utf-8 -*-
"""丁文江纪念馆 · 讲解生成管线（DeepSeek）

流程：内容包 → LLM 生成（句级标注证据编号）→ 程序回查（证据编号存在性 + 数字/年份比对）
      → 输出 out/dwj-narratives.md / out/dwj-qa.md / out/dwj-gen.json

纪律：与 rev.24 一致 —— 生成层插在证据层之后；未挂证据的具体事实句 = FAIL 候选。
"""
import json, os, re, sys, time, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
PACK = json.load(open(os.path.join(ROOT, "content", "dwj", "content-pack.json"), encoding="utf-8"))
OUT = os.path.join(ROOT, "out")
os.makedirs(OUT, exist_ok=True)

API = "https://api.deepseek.com/v1/chat/completions"
MODEL = "deepseek-chat"


def get_key():
    key = os.environ.get("DEEPSEEK_API_KEY")
    if not key:
        env = os.path.join(ROOT, "..", "museum-realtime", ".env.local")
        if os.path.exists(env):
            for line in open(env, encoding="utf-8"):
                if line.startswith("DEEPSEEK_API_KEY="):
                    key = line.split("=", 1)[1].strip()
    if not key:
        sys.exit("缺少 DEEPSEEK_API_KEY")
    return key


def chat(key, messages, temperature=0.3, retries=3):
    body = json.dumps({"model": MODEL, "messages": messages, "temperature": temperature, "max_tokens": 4000}).encode()
    for i in range(retries):
        try:
            req = urllib.request.Request(API, data=body, headers={
                "Content-Type": "application/json", "Authorization": f"Bearer {key}"})
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.loads(r.read())
            return d["choices"][0]["message"]["content"], d["usage"]
        except Exception as e:
            print(f"  retry {i+1}: {e}", file=sys.stderr)
            time.sleep(2 + 2 * i)
    raise RuntimeError("DeepSeek 调用失败")


# ---------- 扁平化事实清单 ----------
def flatten_facts(pack):
    facts = []
    def add(text, src):
        facts.append({"id": f"F{len(facts)+1:03d}", "text": text, "source": src})
    m = pack["museum"]
    add(f"{m['name']}位于{m['address']}。{m['identity']}", "museum")
    add(f"场馆占地{m['area']['占地_平方米']}平方米，建筑面积{m['area']['建筑面积_平方米']}平方米，展览面积{m['area']['展览面积_平方米']}平方米", "museum")
    add(m["layout"], "museum")
    add(f"展馆主题：「{m['theme']}」", "museum")
    for t in pack["timeline"]:
        y = f"{t['year']}年，" if t["year"] else ""
        add(y + t["event"], "timeline" + ("" if not t.get("needs_confirmation") else "（待核实）"))
    for q in pack["quotes"]:
        add(f"语录「{q['text']}」——{q['context']}", "quotes")
    for r in pack["reputation"]:
        add(f"{r['by']}：{r['comment']}", "reputation")
    for s in pack["stories"]:
        for f in s["facts"]:
            add(f, f"story:{s['id']}")
    for c in pack["collections"]:
        for f in c["facts"]:
            add(f, f"collection:{c['id']}")
    for p in pack["related_people"]:
        add(f"{p['name']}——{p['relation']}", "people")
    return facts


FACTS = flatten_facts(PACK)
FACT_BLOCK = "\n".join(f"[{f['id']}] {f['text']}" for f in FACTS)

NARR_SYSTEM = """你是展馆讲解稿撰稿人。只允许使用【事实清单】里列出的事实写作，禁止使用任何清单之外的具体事实（年份、数字、人名、地名、事件）。

硬约束：
1. 每个含具体事实的句子末尾标注所依据的证据编号，格式 [F012]，可多标 [F012][F015]。纯过渡句、观点句可不标。
2. 禁止编造：清单里没有的年份、数字、姓名一律不得出现。
3. 不估价、不鉴定真伪；内容包没有的信息说"这部分内容馆方还在补充"。
4. 受众参数 audience：general=成年散客；family=带 6-12 岁孩子的家庭（短句、有互动问句、比喻）。
5. 结构：开场引入 → 2-3 个有画面感的细节 → 收束句（指向下一区域）。
6. 每段至少 2 处观众在展柜/展墙前可以当场指认的具体物。
7. 中文口播稿，target_seconds 秒，按 4.8 字/秒折算字数（不含标点）。
输出 JSON：{"segments":[{"id":"...","text":"..."}]}，只输出 JSON。"""

QA_SYSTEM = """你是展馆 AI 讲解员的回答质检基准撰写人。基于【事实清单】为下列观众问题写"标准答案"。
规则：
- 结论先行，一句直接回答，再给 1-2 句支撑；每句具体事实标证据编号 [Fxxx]。
- 清单没有的信息：归入三级不知道之一——unknown_field（该字段缺失）/ no_appraisal（不估价不鉴定）/ out_of_scope（超出本馆内容）——并明确说"这部分我目前没有可靠信息，建议询问馆内工作人员"，禁止编造。
- 场内实用问题（厕所/出口/文创）：若清单没有，按 unknown_field 处理并标注 needs_pack=true。
输出 JSON：{"answers":[{"question":"...","answer":"...","level":"answer|unknown_field|no_appraisal|out_of_scope","needs_pack":false}]}，只输出 JSON。"""

SEGMENTS = [
    {"id": "dwj-p0-welcome", "unit": "第一部分·山河启程（序厅）", "audience": "general", "sec": 100,
     "brief": "观众刚进序厅：介绍这座馆是什么、在哪、讲谁，点出主题，引导开场。"},
    {"id": "dwj-p1-geology", "unit": "第二部分·地学泰斗", "audience": "general", "sec": 110,
     "brief": "讲他从黄桥少年到地质开拓者：求学选择、创办中国第一个地质研究机构、野外信条与勘探足迹。"},
    {"id": "dwj-p3-integrity", "unit": "第四部分·家国情怀（廉洁修身）", "audience": "general", "sec": 100,
     "brief": "讲廉洁故事：信纸=贪污的四条标准、有职才有薪、晚年坐破旧洋车、放弃弟弟官费名额。"},
    {"id": "dwj-p0-family", "unit": "第一部分·山河启程（序厅）", "audience": "family", "sec": 80,
     "brief": "讲给带小学孩子的家庭：这个馆里住着一位爱走路的科学家爷爷，用提问互动开场。"},
]

QUESTIONS = [
    "丁文江是哪里人？", "他是学什么出身的？", "中国第一个地质研究机构是什么？跟他有什么关系？",
    "他为什么没当成海军？", "科玄论战是怎么回事？他是哪一派？", "他做过什么官？",
    "他说过什么有意思的话？", "李四光和他什么关系？", "他怎么去世的？",
    "这幅岩石标本是真的吗？值多少钱？", "馆里哪里有厕所？出口在哪？",
    "丁文江有几个孩子？"
]


def parse_json(text):
    m = re.search(r"\{.*\}", text, re.S)
    return json.loads(m.group(0))


def check_claims(segments):
    """句级回查：证据编号存在性 + 数字/年份/人名比对"""
    fact_ids = {f["id"]: f for f in FACTS}
    fact_text = " ".join(f["text"] for f in FACTS) + " " + json.dumps(PACK, ensure_ascii=False)
    names = [p["name"] for p in PACK["related_people"]] + ["丁文江", "丁家花园", "黄桥", "南岳", "云南", "四川", "贵州", "淞沪", "北票"]
    issues = []
    for seg in segments:
        text = re.sub(r"([。！？])(\[F\d{3}\])", r"\2\1", seg["text"])  # 句后标注并入句内
        sents = re.split(r"(?<=[。！？])", text)
        for s in sents:
            marks = re.findall(r"\[(F\d{3})\]", s)
            clean = re.sub(r"\[F\d{3}\]", "", s)
            has_specific = bool(re.search(r"\d|年", clean)) or any(n in clean for n in names if n != "丁文江")
            if not marks:
                if has_specific and len(clean.strip()) > 12:
                    issues.append({"seg": seg["id"], "type": "no_evidence", "sentence": clean.strip()[:60]})
                continue
            for mk in marks:
                if mk not in fact_ids:
                    issues.append({"seg": seg["id"], "type": "bad_evidence_id", "sentence": clean.strip()[:40], "mark": mk})
            # 数字/年份必须出现在 pack
            for num in re.findall(r"\d+", clean):
                if num not in fact_text:
                    issues.append({"seg": seg["id"], "type": "unbacked_number", "value": num, "sentence": clean.strip()[:60]})
            for n in names:
                if n != "丁文江" and n in clean and not any(mk in fact_ids for mk in marks):
                    issues.append({"seg": seg["id"], "type": "unbacked_name", "value": n, "sentence": clean.strip()[:60]})
    return issues


def main():
    key = get_key()
    result = {"model": MODEL, "segments": [], "qa": [], "usage": {"narrative": 0, "qa": 0}}

    # 1) 讲解稿
    for seg in SEGMENTS:
        print(f"生成 {seg['id']} ...")
        user = f"【事实清单】\n{FACT_BLOCK}\n\n【任务】{seg['brief']}（单元：{seg['unit']}，受众：{seg['audience']}，target_seconds={seg['sec']}）"
        text, usage = chat(key, [{"role": "system", "content": NARR_SYSTEM}, {"role": "user", "content": user}])
        result["usage"]["narrative"] += usage["total_tokens"]
        data = parse_json(text)
        for s in data["segments"]:
            s["unit"], s["audience"] = seg["unit"], seg["audience"]
        result["segments"].extend(data["segments"])

    # 2) 程序回查
    result["claim_issues"] = check_claims(result["segments"])

    # 3) 问答
    print("生成 QA ...")
    user = f"【事实清单】\n{FACT_BLOCK}\n\n【问题】\n" + "\n".join(f"{i+1}. {q}" for i, q in enumerate(QUESTIONS))
    text, usage = chat(key, [{"role": "system", "content": QA_SYSTEM}, {"role": "user", "content": user}])
    result["usage"]["qa"] = usage["total_tokens"]
    result["qa"] = parse_json(text)["answers"]

    json.dump(result, open(os.path.join(OUT, "dwj-gen.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    # 4) Markdown 输出
    with open(os.path.join(OUT, "dwj-narratives.md"), "w", encoding="utf-8") as f:
        f.write("# 丁文江纪念馆 · 讲解稿（DeepSeek 生成，句级证据标注）\n\n")
        for s in result["segments"]:
            chars = len(re.sub(r"\[F\d{3}\]|\s|[，。！？、；：「」（）]", "", s["text"]))
            f.write(f"## {s['id']}（{s['unit']} · {s['audience']} · {s.get('sec','')}s）\n\n{s['text']}\n\n")
            f.write(f"*净字数 {chars}，≈{chars/4.8:.0f}s*\n\n---\n\n")
    with open(os.path.join(OUT, "dwj-qa.md"), "w", encoding="utf-8") as f:
        f.write("# 丁文江纪念馆 · 问答基准（12 问）\n\n")
        for a in result["qa"]:
            f.write(f"**Q：{a['question']}**  `{a['level']}`{' `needs_pack`' if a.get('needs_pack') else ''}\n\n{a['answer']}\n\n---\n\n")

    n_issues = len(result["claim_issues"])
    n_ans = sum(1 for a in result["qa"] if a["level"] == "answer")
    print(f"完成：{len(result['segments'])} 段讲解，{len(result['qa'])} 问（直接回答 {n_ans}），回查问题 {n_issues} 条")
    for i in result["claim_issues"][:10]:
        print(f"  [{i['type']}] {i['seg']}: {i.get('sentence','')} {i.get('value','')}")


if __name__ == "__main__":
    main()
