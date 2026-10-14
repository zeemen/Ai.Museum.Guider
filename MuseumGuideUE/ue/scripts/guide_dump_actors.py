# -*- coding: utf-8 -*-
"""枚举 M_GuideDemo 全部演员，输出包围盒尺寸，找异常巨大的几何体。"""
import unreal

OUT = "/tmp/guide_actors_out.txt"
MAP = "/Game/Maps/M_GuideDemo"

_lines = []
def emit(s):
    _lines.append(str(s))

try:
    unreal.EditorLoadingAndSavingUtils.load_map(MAP)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    for a in eas.get_all_level_actors():
        try:
            o, e = a.get_actor_bounds(False)
        except Exception:
            o, e = None, None
        ext = "?" if e is None else "(%.0f,%.0f,%.0f)" % (e.x, e.y, e.z)
        loc = a.get_actor_location()
        emit("%-28s %-26s loc=(%.0f,%.0f,%.0f) 半尺寸=%s" % (
            a.get_actor_label(), a.get_class().get_name(), loc.x, loc.y, loc.z, ext))
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
