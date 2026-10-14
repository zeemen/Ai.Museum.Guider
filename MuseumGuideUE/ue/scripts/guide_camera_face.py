# -*- coding: utf-8 -*-
"""把展台相机改到正对数字人的机位：
视线齐平（Z=225，角色脸部 Z≈236）、正对（yaw=-90 朝角色，pitch=0 水平）、
距离 230cm（可拍到大半身）。"""
import unreal

OUT = "/tmp/guide_camface_out.txt"
MAP = "/Game/Maps/M_GuideDemo"
LOC = unreal.Vector(0.0, 230.0, 225.0)
ROT = unreal.Rotator(roll=0.0, pitch=0.0, yaw=-90.0)

_lines = []
def emit(s):
    _lines.append(str(s))

try:
    unreal.EditorLoadingAndSavingUtils.load_map(MAP)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    for a in eas.get_all_level_actors():
        if a.get_actor_label().startswith("GuideDemoCamera"):
            a.set_actor_location(LOC, False, False)
            a.set_actor_rotation(ROT, False)
            emit("相机已移到 (0,230,225) yaw=-90 pitch=0（正对数字人）")
            break
    else:
        emit("未找到 GuideDemoCamera")
    ok = unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, False)
    emit("已保存（结果=%s）" % ok)
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
