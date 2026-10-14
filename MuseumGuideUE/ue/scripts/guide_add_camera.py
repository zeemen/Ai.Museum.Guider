# -*- coding: utf-8 -*-
"""给 M_GuideDemo 加展台固定机位相机（GuideCamera 标签）。

位置取自实测验证：正面（+Y 侧）170cm、高 150cm、俯角 10°、FOV 60°，
全身构图留余量。幂等：已存在同名标签相机则只校正位姿。
"""
import unreal
import os

OUT = "/tmp/guide_camera_out.txt"
MAP = "/Game/Maps/M_GuideDemo"
TAG = "GuideCamera"
LOC = unreal.Vector(0.0, 170.0, 150.0)
ROT = unreal.Rotator(roll=0.0, pitch=-10.0, yaw=-90.0)

_lines = []
def emit(s):
    _lines.append(str(s))

try:
    unreal.EditorLoadingAndSavingUtils.load_map(MAP)
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    actors = eas.get_all_level_actors()

    cam = None
    for a in actors:
        if a.get_actor_label().startswith("GuideDemoCamera"):
            cam = a
            break

    if cam is None:
        cam = eas.spawn_actor_from_class(unreal.CameraActor, LOC, ROT)
        cam.set_actor_label("GuideDemoCamera")
        emit("相机已创建")
    else:
        emit("相机已存在，校正位姿")

    cam.set_actor_location(LOC, False, False)
    cam.set_actor_rotation(ROT, False)

    cc = cam.get_editor_property("camera_component")
    if cc:
        cc.set_editor_property("field_of_view", 60.0)
        cc.set_editor_property("constrain_aspect_ratio", False)
        emit("FOV=60，解除宽高比约束")

    tags = list(cam.get_editor_property("tags"))
    if TAG not in [str(t) for t in tags]:
        tags.append(unreal.Name(TAG))
        cam.set_editor_property("tags", tags)
    emit("标签就位：%s" % [str(t) for t in tags])

    unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)
    emit("地图已保存")
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
