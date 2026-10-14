# -*- coding: utf-8 -*-
"""Dump 地图里 BP_MH_MuseumGuide 实例上每个 SkeletalMeshComponent 的
资产路径 + 服装资产数，弄清布料到底挂在哪个组件/资产上。"""
import unreal

OUT = "/tmp/guide_skm_dump.txt"
_lines = []

def emit(s):
    _lines.append(str(s))

es = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
es  # keep reference
actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors()
for actor in actors:
    if not actor or not actor.get_class().get_name().startswith("BP_MH_MuseumGuide"):
        continue
    emit("=== " + actor.get_name())
    comps = actor.get_components_by_class(unreal.SkeletalMeshComponent)
    for c in comps:
        if not c:
            continue
        sm = c.skeletal_mesh
        path = sm.get_path_name() if sm else "<None>"
        n_cloth = 0
        if sm:
            try:
                n_cloth = len(sm.get_editor_property("mesh_clothing_assets"))
            except Exception as e:
                n_cloth = -1
        emit("组件 %-16s 资产=%s 服装资产数=%d 可见=%s" % (
            c.get_name(), path, n_cloth, c.is_visible()))

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
print("DONE")
