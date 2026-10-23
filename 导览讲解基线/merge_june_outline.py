# -*- coding: utf-8 -*-
"""把 6 月官方《丁文江纪念馆_内容大纲》（docx 提取稿）增量合并进 content-pack.json。

纪律：只做增量事实（每条挂 S2 来源）；两源冲突处不擅自裁决，进 needs_confirmation。
"""
import json, shutil, os

ROOT = os.path.dirname(os.path.abspath(__file__))
PACK_PATH = os.path.join(ROOT, "content", "dwj", "content-pack.json")
shutil.copy(PACK_PATH, PACK_PATH + ".bak-1.0")

d = json.load(open(PACK_PATH, encoding="utf-8"))
S2 = "6月大纲"

# 1) 版本与来源
d["version"] = "1.1-dwj"
d["sources"] = [
    {"id": "S1", "desc": "《丁文江纪念馆二次改造布展设计方案》江苏华博创意产业有限公司，2026.03（用户提供 PDF）",
     "file": "二次改造布展方案0305.pdf", "status": "confirmed"},
    {"id": "S2", "desc": "《丁文江纪念馆_内容大纲》（2026-06 官方定稿，七部分；用户提供 docx，已成功解析 62 段）",
     "file": "丁文江纪念馆_内容大纲.docx", "status": "confirmed", "extract": ".tmp/dwg_outline.txt（工程内副本）"},
]

# 2) 馆情：官方核心主题与定位（S2 优先，3 月方案降为主题备用）
m = d["museum"]
m["theme"] = "踏遍山河探地脉 以智以行报家国"
m["theme_alt"] = ["以步履探勘华夏 以丹心擎起脊梁（3 月方案）", "山河铸初心 薪火照来人（3 月方案）"]
m["positioning"] = "以「科学救国·经世致用·精神永续」为核心，打造兼具学术深度、教育意义与沉浸体验的科学家精神传承殿堂"

# 3) 展陈结构：官方七部分（S2 定稿）
d["structure"] = [
    {"unit": "第一部分", "title": "山河启程（序厅）", "parts": ["1.1 前言", "1.2 大事年表", "1.3 名人评价"]},
    {"unit": "第二部分", "title": "地学泰斗", "parts": ["2.1 负笈西行 少年励志", "2.2 筚路蓝缕 地脉初开"]},
    {"unit": "第三部分", "title": "博学宏才", "parts": ["3.1 思想交锋 科玄论战", "3.2 经世致用 跨界践行"]},
    {"unit": "第四部分", "title": "家国情怀", "parts": ["4.1 家国担当 初心如磐", "4.2 廉洁修身 克己奉公", "4.3 情感温度 情寄家国"]},
    {"unit": "第五部分", "title": "岩矿奇珍", "parts": ["5.1 史海钩沉 岩矿荟萃（5.1.1 岩石标本 实地印记 / 5.1.2 矿物标本 价值呈现）"]},
    {"unit": "第六部分", "title": "山河之恋", "parts": ["6.1 星陨南岳 风范永存", "6.2 追思缅怀 精神长存"]},
    {"unit": "第七部分", "title": "薪火永续", "parts": ["7.1 典册琳琅 学脉根基", "7.2 研精覃思 丁学研究"]},
]

# 4) timeline：三大人生阶段（S2 新增事实）
d["timeline"].append({
    "year": None,
    "event": "生平划分为三大阶段：成长奠基期（1887-1913）、开拓建树期（1913-1933）、家国担当期（1933-1936）",
    "source": S2 + " 1.2"})

# 5) quotes：科玄论战思想内核
d["quotes"].append({
    "text": "科学是教育和修养最好的工具",
    "context": "科玄论战「四大思想内核」之一，科学人生观主张",
    "source": S2 + " 3.1"})

# 6) reputation：多声部评价（S2 明确的评价主体）
d["reputation"] += [
    {"by": "罗素等国内外学者（经大纲转述）",
     "comment": "多元评语共同勾勒其「新时代最良善、最有用的中国人」的完人形象",
     "source": S2 + " 1.3"},
    {"by": "英国《自然》杂志",
     "comment": "国际学界层面对其有评价（评语原文待馆方提供）",
     "source": S2 + " 1.3"},
    {"by": "蔡元培",
     "comment": "跨界领域对其有评价（评语原文待馆方提供）",
     "source": S2 + " 1.3"},
]

# 7) stories：单元改号（旧→新）+ 新增故事
unit_map = {
    "integrity-standards": "第四部分 / 廉洁修身",
    "brother-scholarship": "第四部分 / 廉洁修身",
    "ke-xuan-debate": "第三部分 / 思想交锋",
    "navy-dream": "第三部分 / 经世致用",
    "field-work": "第二部分 / 筚路蓝缕",
    "last-days": "第六部分 / 星陨南岳",
}
for s in d["stories"]:
    if s["id"] in unit_map:
        s["unit"] = unit_map[s["id"]]

for s in d["stories"]:
    if s["id"] == "ke-xuan-debate":
        s["facts"] += [
            "丁文江提炼并展示「科学是教育和修养最好的工具」等四大思想内核",
            "论战影响：推动科学精神在中国普及、打破玄学桎梏"]
    if s["id"] == "last-days":
        s["facts"].append("星陨南岳单元完整还原南岳考察的科学目的、煤气中毒意外经过与逝世前状况")

d["stories"].append({
    "id": "institution-builder",
    "unit": "第二部分 / 筚路蓝缕",
    "title": "从无到有：机构体系与学术成果",
    "source": S2 + " 2.2",
    "facts": [
        "创办地质研究所、地质调查所、中国地质学会等「四大机构」，将中国地质学从无到有带入现代科学轨道",
        "代表性学术成果：区域地质调查、地层学理论（丰宁系分层、造山运动三期学说）、编制《中华民国新地图》",
        "以实地实证纠正「山西煤铁」的既有认知，体现科学实证精神",
        "以「师徒制」育才，培养「十八罗汉」传为佳话，并提出「青年五超」期许"]})
d["stories"].append({
    "id": "six-fields",
    "unit": "第三部分 / 经世致用",
    "title": "六大实践领域",
    "source": S2 + " 3.2",
    "facts": [
        "科研管理：任中央研究院总干事，推动中国科研制度化、统筹化",
        "军事研究：有犀利的国防建言与详实的军事著作",
        "城市治理：淞沪商埠督办任上推进市政规划与治理（职衔表述两源不一，待核实）",
        "边疆经略：聚焦西南，主张国家领土完整与资源开发",
        "实业兴邦：任北票煤矿总经理，形成「地质-矿产-实业」链条",
        "文学创作：行旅创作丰富其人文侧面"]})
d["stories"].append({
    "id": "works-map",
    "unit": "第七部分 / 薪火永续",
    "title": "著作地图与丁学",
    "source": S2 + " 7.1/7.2",
    "facts": [
        "著作按「地质科学、思想学术、行旅创作」三大类别梳理",
        "《丰宁系的分层》为中国南方地层划分建立第一个科学标准",
        "《漫游散记》是科学散文的开创性作品",
        "后世「丁学」研究围绕其生平、地质、思想、跨界实践四大主题展开"]})

# 8) collections：岩矿解说牌双层面结构（S2 明确的展陈手法）
for c in d["collections"]:
    if c["id"] == "rock-samples":
        c["unit"] = "第五部分 / 岩矿奇珍"
        c["facts"] += [
            "解说牌采用双层面信息：科学参数 +「丁文江关联信息」（采集地、采集时间、研究手稿节选）",
            "岩石标本与其勘探路线地理关联，每块标本对应某次具体考察或研究报告",
            "矿物标本突出应用价值维度，与「实业兴邦」主题及北票煤矿实践相呼应"]

# 9) unknowns / needs_confirmation
d["unknowns"] += [
    "「四大机构」第四所的名称（6 月大纲仅列地质研究所、地质调查所、中国地质学会三所）",
    "「青年五超」的具体内容",
    "罗素、英国《自然》杂志、蔡元培评语的原文"]
d["needs_confirmation"] = [
    "「1913 年留学」与通行生平表述的出入（timeline 第 4 条；6 月大纲以 1887-1913 为成长奠基期，不改判，待馆方核实）",
    "淞沪商埠职衔表述不一（3 月方案「总办」/ 6 月大纲「督办」），待馆方核实",
    "6 月大纲为叙事型内容大纲，未含互动展项清单——12 个互动展项仍以 3 月方案（S1）为准，落地展项待馆方确认",
]

json.dump(d, open(PACK_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

# 校验可解析 + 统计
d2 = json.load(open(PACK_PATH, encoding="utf-8"))
print("version:", d2["version"])
print("structure:", len(d2["structure"]), "parts")
print("timeline:", len(d2["timeline"]), "| quotes:", len(d2["quotes"]), "| reputation:", len(d2["reputation"]),
      "| stories:", len(d2["stories"]), "| collections:", len(d2["collections"]),
      "| unknowns:", len(d2["unknowns"]), "| needs_confirmation:", len(d2["needs_confirmation"]))
