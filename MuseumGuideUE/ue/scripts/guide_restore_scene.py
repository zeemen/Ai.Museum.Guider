# -*- coding: utf-8 -*-
"""guide_restore_scene.py —— 恢复诊断期间删掉的场景元素：
天空大气、天光、地板（幂等：先删同名旧演员再重建）。"""
import unreal

OUT = "/tmp/guide_restore_out.txt"
MAP = "/Game/Maps/M_GuideDemo"
_lines = []

def emit(s):
    _lines.append(str(s))

def light_comp(actor):
    try:
        comps = actor.get_components_by_class(unreal.LightComponent)
        return comps[0] if comps else None
    except Exception:
        return None

try:
    unreal.EditorLoadingAndSavingUtils.load_map(MAP)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)

    # 清掉旧的待重建演员
    for a in list(eas.get_all_level_actors()):
        if a and a.get_actor_label() in ("GuideDemoAtmosphere", "GuideDemoSkyLight", "GuideDemoFloor"):
            eas.destroy_actor(a)

    atm = eas.spawn_actor_from_class(unreal.SkyAtmosphere,
                                     unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
    if atm:
        atm.set_actor_label("GuideDemoAtmosphere")
        emit("大气就位")

    sky = eas.spawn_actor_from_class(unreal.SkyLight,
                                     unreal.Vector(0, 0, 300), unreal.Rotator(0, 0, 0))
    if sky:
        sky.set_actor_label("GuideDemoSkyLight")
        sc = light_comp(sky)
        if sc:
            try:
                sc.set_mobility(unreal.ComponentMobility.MOVABLE)
                sc.set_editor_property("real_time_capture", True)
            except Exception:
                pass
        emit("天光就位")

    plane = unreal.load_object(None, "/Engine/BasicShapes/Plane.Plane")
    if plane:
        floor = eas.spawn_actor_from_class(unreal.StaticMeshActor,
                                           unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
        if floor:
            try:
                floor.static_mesh_component.set_mobility(unreal.ComponentMobility.MOVABLE)
                floor.static_mesh_component.set_static_mesh(plane)
            except Exception as e:
                emit("地面网格设置异常：" + repr(e))
            floor.set_actor_scale3d(unreal.Vector(80.0, 80.0, 1.0))
            floor.set_actor_label("GuideDemoFloor")
            emit("地板就位")

    unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)
    emit("已保存")
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
print("DONE")
