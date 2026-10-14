# -*- coding: utf-8 -*-
"""guide_setup_map.py —— 创建导览演示地图并打 GuideAutoWire 标签
用法（UnrealEditor-Cmd）：
  UnrealEditor-Cmd "<uproject>" -ExecutePythonScript="<此文件>" -stdout -unattended -nopause
产出：/Game/Maps/M_GuideDemo（含 BP_MH_MuseumGuide 实例，带 GuideAutoWire 标签）
说明：GuideDriverSubsystem 开启 bAutoWireFromTags 后会在运行时自动接线，
      故地图侧只需打标签，无需任何组件/蓝图节点。
"""
import unreal

BP_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/BP_MH_MuseumGuide"
MAP_PATH = "/Game/Maps/M_GuideDemo"
OUT = "/tmp/guide_setup_map_out.txt"

lines = []


def emit(msg):
    lines.append(str(msg))
    unreal.log(msg)


def flush():
    with open(OUT, "w") as f:
        f.write("\n".join(lines))


try:
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)

    # 1) 新建/加载演示地图
    if unreal.EditorAssetLibrary.does_asset_exist(MAP_PATH):
        emit("地图已存在，加载：" + MAP_PATH)
        les.load_level(MAP_PATH)
    else:
        emit("新建地图：" + MAP_PATH)
        les.new_level(MAP_PATH)

    # 2) 复用或 spawn 导览员
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    actor_cls = unreal.load_object(None, BP_PATH + "_C")
    if actor_cls is None:
        bp = unreal.load_object(None, BP_PATH)
        actor_cls = bp.generated_class() if bp else None
    if actor_cls is None:
        raise RuntimeError("无法加载 " + BP_PATH)
    emit("蓝图类加载成功：" + actor_cls.get_name())

    existing = unreal.GameplayStatics.get_all_actors_of_class(world, actor_cls)
    if existing:
        actor = existing[0]
        emit("复用已有实例：" + actor.get_name())
    else:
        actor = eas.spawn_actor_from_class(actor_cls, unreal.Vector(0, 0, 92), unreal.Rotator(0, 0, 0))
        emit("spawn 完成：" + (actor.get_name() if actor else "FAILED"))
    if actor is None:
        raise RuntimeError("spawn 失败")

    # 3) 打自动接线标签（持久化在地图里）
    tag = "GuideAutoWire"
    tags = list(actor.tags)
    if tag not in tags:
        tags.append(tag)
        actor.tags = tags
        emit("已打标签：" + tag)
    else:
        emit("标签已存在：" + tag)

    # 4) 保存
    les.save_current_level()
    emit("地图已保存")
except Exception as e:
    emit("ERROR: " + repr(e))
finally:
    flush()
