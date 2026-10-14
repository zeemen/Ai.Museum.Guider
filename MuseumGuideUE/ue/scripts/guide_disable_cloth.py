# -*- coding: utf-8 -*-
"""禁用身体网格的布料模拟（游戏模式下默认服装会炸成气球）。
做法：清空 SKM 的 mesh_clothing_assets 数组并保存。幂等。"""
import unreal
import os

OUT = "/tmp/guide_cloth_out.txt"
BODY = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/Body/SKM_MH_MuseumGuide_BodyMesh"

_lines = []
def emit(s):
    _lines.append(str(s))

try:
    m = unreal.EditorAssetLibrary.load_asset(BODY)
    if not m:
        raise RuntimeError("找不到 " + BODY)
    emit("资产类型：" + m.get_class().get_name())

    # 探测服装相关属性名
    props = [p for p in dir(m) if "clothing" in p.lower() or "cloth" in p.lower()]
    emit("cloth 属性：" + str(props))

    key = None
    for cand in ("mesh_clothing_assets", "clothing_assets"):
        if cand in props:
            key = cand
            break
    if not key:
        emit("未找到可写服装数组属性，仅列出探测结果")
    else:
        assets = m.get_editor_property(key)
        emit("当前服装资产数：%d" % len(assets))
        if len(assets) > 0:
            m.set_editor_property(key, [])
            unreal.EditorAssetLibrary.save_loaded_asset(m)
            emit("已清空并保存")
        else:
            emit("本来就为空，无需处理")
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
