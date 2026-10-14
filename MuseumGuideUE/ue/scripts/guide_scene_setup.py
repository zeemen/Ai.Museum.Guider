# -*- coding: utf-8 -*-
"""guide_scene_setup.py —— 给 M_GuideDemo 装配可目视验收的场景
幂等策略：先把旧的 GuideDemo* 装饰 Actor 删掉，再重建（地图里只保留导览员）。
添加内容：方向光 + 大气 + 天光 + 地面 + 观察机位（PlayerStart，-game 时出生点）。
用法：
  UnrealEditor-Cmd "<uproject>" -ExecutePythonScript="<此文件>" -stdout -unattended -nopause
"""
import unreal

MAP_PATH = "/Game/Maps/M_GuideDemo"
MH_BP = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/BP_MH_MuseumGuide"
PREFIX = "GuideDemo"
OUT = "/tmp/guide_scene_out.txt"

dist_cm = 115.0      # 机位到导览员的水平距离（近景半身）
height_cm = 168.0    # 角色身高，用于推算脸部高度

lines = []


def emit(m):
    lines.append(str(m))
    unreal.log("[GuideScene] " + str(m))


def flush():
    with open(OUT, "w") as f:
        f.write("\n".join(lines))


def light_comp(actor):
    """拿到 Actor 上的第一个 LightComponent（Python 里没有 xxx_component 便捷名）"""
    try:
        comps = actor.get_components_by_class(unreal.LightComponent)
        return comps[0] if comps else None
    except Exception:
        return None


try:
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    ues = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)

    if not unreal.EditorAssetLibrary.does_asset_exist(MAP_PATH):
        raise RuntimeError("找不到地图 " + MAP_PATH + "，请先跑 guide_setup_map.py")
    les.load_level(MAP_PATH)
    emit("地图已加载：" + MAP_PATH)

    world = ues.get_editor_world()
    actors = list(eas.get_all_level_actors())
    emit("场景现有 Actor %d 个" % len(actors))

    # ---- 定位导览员 ----
    actor_cls = unreal.load_object(None, MH_BP + "_C")
    if actor_cls is None:
        bp = unreal.load_object(None, MH_BP)
        actor_cls = bp.generated_class() if bp else None
    guide = None
    for a in actors:
        if actor_cls and a.get_class() == actor_cls:
            guide = a
            break
    if guide is None:
        raise RuntimeError("地图里没有导览员实例，请先跑 guide_setup_map.py")
    gpos = guide.get_actor_location()
    emit("导览员：%s  X=%.0f Y=%.0f Z=%.0f" % (guide.get_name(), gpos.x, gpos.y, gpos.z))

    # ---- 清理旧装饰（保留导览员） ----
    removed = 0
    for a in list(eas.get_all_level_actors()):
        if a == guide:
            continue
        if a.get_actor_label().startswith(PREFIX):
            eas.destroy_actor(a)
            removed += 1
    if removed:
        emit("清理旧装饰 %d 个" % removed)

    # ---- 1) 方向光 ----
    sun = eas.spawn_actor_from_class(unreal.DirectionalLight,
                                     unreal.Vector(0, 0, 500),
                                     unreal.Rotator(roll=0.0, pitch=-40.0, yaw=140.0))
    if sun:
        sun.set_actor_label(PREFIX + "Sun")
        lc = light_comp(sun)
        if lc:
            try:
                lc.set_mobility(unreal.ComponentMobility.MOVABLE)
            except Exception:
                pass
            for prop, val in (("intensity", 4.0), ("cast_shadows", True),
                              ("use_temperature", False)):
                try:
                    lc.set_editor_property(prop, val)
                except Exception:
                    pass
        emit("方向光就位：" + sun.get_name())

    # ---- 2) 天空大气 ----
    atm = eas.spawn_actor_from_class(unreal.SkyAtmosphere,
                                     unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
    if atm:
        atm.set_actor_label(PREFIX + "Atmosphere")
        emit("大气就位：" + atm.get_name())

    # ---- 3) 天光 ----
    sky = eas.spawn_actor_from_class(unreal.SkyLight,
                                     unreal.Vector(0, 0, 300), unreal.Rotator(0, 0, 0))
    if sky:
        sky.set_actor_label(PREFIX + "SkyLight")
        sc = light_comp(sky)
        if sc:
            try:
                sc.set_mobility(unreal.ComponentMobility.MOVABLE)
            except Exception:
                pass
            for prop, val in (("intensity", 1.0), ("real_time_capture", True)):
                try:
                    sc.set_editor_property(prop, val)
                except Exception:
                    pass
        emit("天光就位：" + sky.get_name())

    # ---- 4) 地面 ----
    plane_mesh = unreal.load_object(None, "/Engine/BasicShapes/Plane.Plane")
    if plane_mesh:
        floor = eas.spawn_actor_from_class(unreal.StaticMeshActor,
                                           unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
        if floor:
            try:
                floor.static_mesh_component.set_mobility(unreal.ComponentMobility.MOVABLE)
                floor.static_mesh_component.set_static_mesh(plane_mesh)
            except Exception as e:
                emit("地面网格设置异常：" + repr(e))
            floor.set_actor_scale3d(unreal.Vector(80.0, 80.0, 1.0))
            floor.set_actor_label(PREFIX + "Floor")
            emit("地面就位：" + floor.get_name())

    # ---- 5) 观察机位（正对导览员；角色面朝 +Y，机位在 +Y 侧朝 -Y 看） ----
    cam_z = gpos.z + height_cm * 0.42 - 4.0
    ps = eas.spawn_actor_from_class(unreal.PlayerStart,
                                    unreal.Vector(gpos.x, gpos.y + dist_cm, cam_z),
                                    unreal.Rotator(roll=0.0, pitch=0.0, yaw=-90.0))
    if ps:
        ps.set_actor_label(PREFIX + "Cam")
        ps.set_actor_location(unreal.Vector(gpos.x, gpos.y + dist_cm, cam_z), False, False)
        ps.set_actor_rotation(unreal.Rotator(roll=0.0, pitch=0.0, yaw=-90.0), False)
        emit("机位就位：X=%.0f Y=%.0f Z=%.0f，Yaw=-90（正面），距角色 %.0fcm"
             % (gpos.x, gpos.y + dist_cm, cam_z, dist_cm))

    les.save_current_level()
    emit("场景已保存")
except Exception as e:
    emit("ERROR: " + repr(e))
finally:
    flush()
