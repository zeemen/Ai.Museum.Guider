# -*- coding: utf-8 -*-
# 从 M_GuideDemo 删除地板（StaticMeshActor），验证球体来源
import unreal

OUT = "/tmp/guide_delfloor_out.txt"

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

deleted = 0
for a in eas.get_all_level_actors():
    if a is None:
        continue
    if a.get_class().get_name() == "StaticMeshActor":
        emit("删除: %s 网格组件可见性如上" % a.get_name())
        eas.destroy_actor(a)
        deleted += 1

emit("共删除 %d 个 StaticMeshActor" % deleted)
if deleted > 0:
    ok = unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, False)
    emit("保存=%s" % ok)
emit("完成")
