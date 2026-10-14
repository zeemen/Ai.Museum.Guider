# -*- coding: utf-8 -*-
"""mh_swap_head_tex.py —— 修复灰脸：把 LOD0-4 皮肤 MI 的烘焙贴图参数
改指向完好的 T_Head_LOD5to7 系列贴图（直接编辑 texture_parameter_values）。
"""
import unreal
import traceback

OUT = "/tmp/mh_swap_out.txt"
B = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/Face"
MIS = [
    B + "/Materials/MI_Face_Skin_Baked_LOD0",
    B + "/Materials/MI_Face_Skin_Baked_LOD1",
    B + "/Materials/MI_Face_Skin_Baked_LOD2",
    B + "/Materials/MI_Face_Skin_Baked_LOD3",
    B + "/Materials/MI_Face_Skin_Baked_LOD4",
]
SWAPS = {
    "Basecolor Baked": B + "/Baked/T_Head_LOD5to7_BC",
    "Normal Baked": B + "/Baked/T_Head_LOD5to7_N",
    "SRMF Baked": B + "/Baked/T_Head_LOD5to7_SRMF",
    "Scatter Baked": B + "/Baked/T_Head_LOD5to7_Scatter",
}
_buf = []
def emit(s): _buf.append(str(s)); unreal.log("[SwapTex] " + str(s))

try:
    lib = unreal.EditorAssetLibrary
    texs = {}
    for param, path in SWAPS.items():
        t = unreal.load_asset(path)
        if t is None:
            emit("源贴图缺失：%s" % path)
        texs[param] = t

    for mp in MIS:
        if not lib.does_asset_exist(mp):
            emit("跳过（不存在）" + mp.split("/")[-1])
            continue
        mi = unreal.load_asset(mp)
        vals = mi.get_editor_property("texture_parameter_values")
        new_vals = []
        n_changed = 0
        for v in vals:
            name = v.get_editor_property("parameter_info").get_editor_property("name")
            if str(name) in texs and texs[str(name)] is not None:
                v.set_editor_property("parameter_value", texs[str(name)])
                n_changed += 1
            new_vals.append(v)
        mi.set_editor_property("texture_parameter_values", new_vals)
        lib.save_asset(mp, only_if_is_dirty=False)
        emit("%s 改写 %d 个纹理参数并保存" % (mp.split("/")[-1], n_changed))
    emit("== 完成 ==")
except Exception:
    emit(traceback.format_exc())
    emit("== 失败 ==")
finally:
    with open(OUT, "w") as f:
        f.write("\n".join(_buf) + "\n")
