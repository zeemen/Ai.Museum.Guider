# -*- coding: utf-8 -*-
"""诊断：临时删除天光与大气（保留方向光/地面/角色/相机），验证穹顶是否来自天空管线。"""
import unreal

OUT = "/tmp/guide_skyoff_out.txt"
MAP = "/Game/Maps/M_GuideDemo"
REMOVE = {"GuideDemoSkyLight", "GuideDemoAtmosphere"}

_lines = []
def emit(s):
    _lines.append(str(s))

try:
    unreal.EditorLoadingAndSavingUtils.load_map(MAP)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    for a in list(eas.get_all_level_actors()):
        if a.get_actor_label() in REMOVE:
            emit("删除：" + a.get_actor_label())
            eas.destroy_actor(a)
    unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)
    emit("已保存")
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
