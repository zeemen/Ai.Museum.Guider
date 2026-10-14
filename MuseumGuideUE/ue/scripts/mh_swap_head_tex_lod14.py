# -*- coding: utf-8 -*-
"""mh_swap_head_tex_lod14.py —— 给 LOD1-4 皮肤 MI 追加缺失的烘焙贴图参数覆盖，
全部指向完好的 T_Head_LOD5to7 系列（LOD1-4 原本不覆盖这几个参数，
继承父材质默认的空纹理，远处会灰脸）。"""
import unreal
import traceback

OUT = "/tmp/mh_swap14_out.txt"
B = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/Face"
MIS = [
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
def emit(s): _buf.append(str(s)); unreal.log("[SwapTex14] " + str(s))

try:
    lib = unreal.EditorAssetLibrary
    texs = {}
    for param, path in SWAPS.items():
        texs[param] = unreal.load_asset(path)

    for mp in MIS:
        mi = unreal.load_asset(mp)
        vals = mi.get_editor_property("texture_parameter_values")
        existing = {str(v.get_editor_property("parameter_info").get_editor_property("name")) for v in vals}
        added = 0
        for param, tex in texs.items():
            if tex is None:
                continue
            if param in existing:
                for v in vals:
                    if str(v.get_editor_property("parameter_info").get_editor_property("name")) == param:
                        v.set_editor_property("parameter_value", tex)
            else:
                v = unreal.TextureParameterValue()
                v.set_editor_property("parameter_info",
                                      unreal.MaterialParameterInfo(param))
                v.set_editor_property("parameter_value", tex)
                vals.append(v)
                added += 1
        mi.set_editor_property("texture_parameter_values", vals)
        lib.save_asset(mp, only_if_is_dirty=False)
        emit("%s 追加 %d 个覆盖并保存" % (mp.split("/")[-1], added))
    emit("== 完成 ==")
except Exception:
    emit(traceback.format_exc())
    emit("== 失败 ==")
finally:
    with open(OUT, "w") as f:
        f.write("\n".join(_buf) + "\n")
