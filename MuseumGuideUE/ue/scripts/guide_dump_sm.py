# -*- coding: utf-8 -*-
# 列出场景所有 StaticMeshActor 的详细信息
import unreal

OUT = "/tmp/guide_sm_out.txt"

def emit(msg):
    with open(OUT, "a", encoding="utf-8") as f:
        f.write(msg + "\n")
    unreal.log(msg)

open(OUT, "w").close()

ues = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
if ues is None or eas is None:
    emit("子系统获取失败")
    raise SystemExit(1)
if not unreal.EditorLoadingAndSavingUtils.load_map("/Game/Maps/M_GuideDemo"):
    emit("加载地图失败")
    raise SystemExit(1)

count = 0
for a in eas.get_all_level_actors():
    if a is None:
        continue
    count += 1
    cls = a.get_class().get_name()
    loc = a.get_actor_location()
    scale = a.get_actor_scale3d()
    rot = a.get_actor_rotation()
    info = "[%d] %s (%s) loc=(%.0f,%.0f,%.0f) scale=(%.1f,%.1f,%.1f) rot=(%.0f,%.0f,%.0f)" % (
        count, a.get_name(), cls, loc.x, loc.y, loc.z,
        scale.x, scale.y, scale.z, rot.roll, rot.pitch, rot.yaw)
    for c in a.get_components_by_class(unreal.StaticMeshComponent):
        if c and c.static_mesh:
            info += "  网格=" + c.static_mesh.get_path_name()
            info += "  可见=%s" % c.visible
            break
    emit(info)

emit("共 %d 个演员" % count)
