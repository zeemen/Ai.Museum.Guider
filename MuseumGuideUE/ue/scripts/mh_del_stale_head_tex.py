# -*- coding: utf-8 -*-
"""mh_del_stale_head_tex.py —— 删除空的头部烘焙贴图（已备份到 /tmp/mh_baked_backup），
随后由 mh_rebake_sync.py 重建时重新生成。"""
import unreal
import traceback

OUT = "/tmp/mh_del_tex_out.txt"
B = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/Face/Baked"
TARGETS = [B + "/T_Head_BC", B + "/T_Head_N", B + "/T_Head_SRMF", B + "/T_Head_Scatter"]
_buf = []
try:
    lib = unreal.EditorAssetLibrary
    for t in TARGETS:
        ok = lib.delete_asset(t)
        _buf.append("删除 %s -> %s" % (t.split("/")[-1], ok))
except Exception:
    _buf.append(traceback.format_exc())
with open(OUT, "w") as f:
    f.write("\n".join(_buf) + "\n")
