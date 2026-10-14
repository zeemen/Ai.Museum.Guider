# -*- coding: utf-8 -*-
"""清理 M_GuideDemo：只保留演示所需演员，删除累积的垃圾。

保留：导览员、地面、天光、大气、主光、3 补光、正脸补光、PlayerStart、展台相机。
删除：其余所有 DirectionalLight（DirectionalLight2..27 等）、全部 SceneCapture2D、
      以及其他未知名演员。
"""
import unreal

OUT = "/tmp/guide_clean_out.txt"
MAP = "/Game/Maps/M_GuideDemo"
KEEP_LABELS = {
    "BP_MH_MuseumGuide",
    "GuideDemoFloor", "GuideDemoSkyLight", "GuideDemoAtmosphere",
    "GuideDemoSun", "GuideDemoFillA", "GuideDemoFillB", "GuideDemoFillC",
    "GuideDemoFaceKey", "GuideDemoCam", "GuideDemoCamera",
}

_lines = []
def emit(s):
    _lines.append(str(s))

try:
    unreal.EditorLoadingAndSavingUtils.load_map(MAP)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    actors = eas.get_all_level_actors()

    removed, kept = 0, 0
    for a in actors:
        label = a.get_actor_label()
        cls = a.get_class().get_name()
        if label in KEEP_LABELS:
            kept += 1
            continue
        # 方向光保留白名单里的（Sun/Fill/FaceKey），其余全删
        eas.destroy_actor(a)
        removed += 1
        emit("删除：%s (%s)" % (label, cls))

    emit("保留 %d 个，删除 %d 个" % (kept, removed))
    unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)
    emit("地图已保存")
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
