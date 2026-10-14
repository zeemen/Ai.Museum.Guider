# -*- coding: utf-8 -*-
"""mh_probe_face_anim2.py —— 从地图实例读 Face 组件的 AnimClass 与 Rig 资产"""
import unreal

OUT = "/tmp/mh_face_anim_probe.txt"
lines = []

les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
if unreal.EditorAssetLibrary.does_asset_exist("/Game/Maps/M_GuideDemo"):
    les.load_level("/Game/Maps/M_GuideDemo")

world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
actors = unreal.GameplayStatics.get_all_actors_of_class(world, unreal.Actor)
face = None
for a in actors:
    for c in a.get_components_by_class(unreal.SkeletalMeshComponent):
        if "face" in c.get_name().lower():
            face = c
            lines.append("actor: %s comp: %s" % (a.get_name(), c.get_name()))
            break
    if face:
        break

if face:
    try:
        ac = face.get_editor_property("anim_class")
        lines.append("anim_class: %s" % (ac.get_name() if ac else None))
        if ac:
            lines.append("anim_class_path: %s" % ac.get_path_name())
    except Exception as e:
        lines.append("anim_class ERR %r" % e)
    mesh = face.get_editor_property("skeletal_mesh_asset")
    if mesh:
        try:
            rig = mesh.get_editor_property("default_animating_rig")
            lines.append("default_animating_rig: %s %s" % (rig.get_name() if rig else None,
                                                           rig.get_path_name() if rig else ""))
        except Exception as e:
            lines.append("rig ERR %r" % e)
else:
    lines.append("NO FACE COMPONENT FOUND; actors=%d" % len(actors))

with open(OUT, "w") as f:
    f.write("\n".join(lines))
