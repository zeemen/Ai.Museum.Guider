# -*- coding: utf-8 -*-
# 定位巨型球体：生成隐藏不同角色组件的地图变体
# 用法：UnrealEditor-Cmd <uproject> -run=pythonscript -script=本文件
import unreal

OUT = "/tmp/guide_iso_out.txt"

def emit(msg):
    with open(OUT, "a", encoding="utf-8") as f:
        f.write(msg + "\n")
    unreal.log(msg)

open(OUT, "w").close()

eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
ues = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
if eas is None or ues is None:
    emit("子系统获取失败")
    raise SystemExit(1)
world = ues.get_editor_world()
if not unreal.EditorLoadingAndSavingUtils.load_map("/Game/Maps/M_GuideDemo"):
    emit("加载地图失败")
    raise SystemExit(1)
world = ues.get_editor_world()

# 找角色
guide = None
for a in eas.get_all_level_actors():
    if a and "BP_MH_MuseumGuide" in a.get_name():
        guide = a
        break
if guide is None:
    emit("找不到角色")
    raise SystemExit(1)

# 收集目标组件（名字匹配）
targets = {}
for c in guide.get_components_by_class(unreal.PrimitiveComponent):
    if c is None:
        continue
    n = c.get_name()
    if n in ("SkeletalMesh", "Body", "Face"):
        targets[n] = c
emit("找到组件: " + ", ".join(sorted(targets.keys())))

for name, comp in targets.items():
    map_name = "M_Iso_No" + name
    path = "/Game/Maps/" + map_name
    # 先隐藏该组件
    comp.set_visibility(False, True)
    # 另存为新地图
    ok = unreal.EditorLoadingAndSavingUtils.save_map_asset(
        world, path, True)
    emit("%s -> %s 保存=%s" % (name, path, ok))
    # 恢复可见（供下一个变体使用）
    comp.set_visibility(True, True)

emit("完成")
