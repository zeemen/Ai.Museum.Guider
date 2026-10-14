# -*- coding: utf-8 -*-
# 从 M_GuideDemo 删除 SkyAtmosphere（M1/Metal 渲染损坏成巨型球壳）
import unreal

OUT = "/tmp/guide_delatm_out.txt"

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
for a in list(eas.get_all_level_actors()):
    if a is None:
        continue
    if a.get_class().get_name() == "SkyAtmosphere":
        emit("删除: %s" % a.get_name())
        eas.destroy_actor(a)
        deleted += 1

emit("共删除 %d 个 SkyAtmosphere" % deleted)
if deleted > 0:
    ok = unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, False)
    emit("保存=%s" % ok)
emit("完成")
