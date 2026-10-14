# -*- coding: utf-8 -*-
"""mh_dump_face_names.py —— 全量导出 MetaHuman 脸部资产的形态键名到 /tmp"""
import unreal

ASSET = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/Face/SKM_MH_MuseumGuide_FaceMesh"
OUT = "/tmp/mh_face_morphs.txt"


def mname(m):
    for attr in ("get_name", "get_fname"):
        fn = getattr(m, attr, None)
        if fn:
            try:
                return str(fn())
            except Exception:
                pass
    try:
        return str(m.get_editor_property("Name"))
    except Exception:
        return str(m)


mesh = unreal.load_object(None, ASSET)
lines = []
if mesh is None:
    lines.append("LOAD FAILED")
else:
    try:
        mlist = list(mesh.morph_targets)
    except Exception:
        mlist = list(mesh.get_editor_property("morph_targets") or [])
    names = sorted(set(mname(m) for m in mlist))
    lines.append("COUNT %d" % len(names))
    lines.extend(names)

with open(OUT, "w") as f:
    f.write("\n".join(lines))
unreal.log("dump done: %s" % lines[0])
