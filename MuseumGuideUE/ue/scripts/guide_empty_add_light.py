# -*- coding: utf-8 -*-
"""在 M_Empty 里加方向光 + 参照立方体（最小可渲染场景）。"""
import unreal

OUT = "/tmp/guide_empty2_out.txt"
_lines = []

def emit(s):
    _lines.append(str(s))

try:
    els = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    els.load_level("/Game/Maps/M_Empty")

    sun = eas.spawn_actor_from_class(unreal.DirectionalLight,
                                     unreal.Vector(0, 0, 500),
                                     unreal.Rotator(roll=0.0, pitch=-45.0, yaw=30.0))
    if sun:
        sun.set_actor_label("EmptySun")
        emit("方向光就位")

    cube = unreal.load_object(None, "/Engine/BasicShapes/Cube.Cube")
    if cube:
        box = eas.spawn_actor_from_class(unreal.StaticMeshActor,
                                         unreal.Vector(300, 0, 50),
                                         unreal.Rotator(0, 0, 0))
        if box:
            box.static_mesh_component.set_static_mesh(cube)
            box.set_actor_label("EmptyCube")
            emit("立方体就位")

    plane = unreal.load_object(None, "/Engine/BasicShapes/Plane.Plane")
    if plane:
        floor = eas.spawn_actor_from_class(unreal.StaticMeshActor,
                                           unreal.Vector(0, 0, 0),
                                           unreal.Rotator(0, 0, 0))
        if floor:
            floor.static_mesh_component.set_static_mesh(plane)
            floor.set_actor_scale3d(unreal.Vector(50.0, 50.0, 1.0))
            floor.set_actor_label("EmptyFloor")
            emit("地板就位")

    ps = eas.spawn_actor_from_class(unreal.PlayerStart,
                                    unreal.Vector(0, 0, 100),
                                    unreal.Rotator(roll=0.0, pitch=0.0, yaw=0.0))
    if ps:
        ps.set_actor_label("EmptyStart")
        emit("PlayerStart就位")

    els.save_current_level()
    emit("已保存")
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
print("DONE")
