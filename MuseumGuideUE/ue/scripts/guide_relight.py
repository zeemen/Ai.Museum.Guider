# -*- coding: utf-8 -*-
"""guide_relight.py —— 精简布光：5 盏互相竞争的方向光 → 标准三点布光。

背景：地图里有 Sun/FillA/FillB/FillC/FaceKey 共 5 盏方向光，全部 cast_shadows，
forward shading 下触发「Multiple directional lights are competing...」橙色警告，
且正面两盏对打导致脸部光影平淡。

方案（角色正面朝 +Y，相机在 +Y 侧朝 -Y 看，画面右 = 世界 +X）：
  GuideDemoKey  主光   从正面左上打  pitch=-25 yaw=-70  intensity 5.0  投影  priority=2
  GuideDemoFill 补光   从正面右上打  pitch=-15 yaw=-110 intensity 1.8  无影  priority=1
  GuideDemoRim  轮廓光 从后上方打    pitch=-26 yaw=80   intensity 2.5  无影  priority=0
  GuideDemoSkyLight 保留（环境底光，非方向光不参与竞争）
全部 Movable（本场景运行时点灯 + Lumen GI，无需烘焙）。
幂等：先删旧灯再建新灯；保存用 save_current_level + save_asset 双保险
（commandlet 里 set_actor_rotation 可能不脏标记，save_asset 强存）。
"""
import unreal

OUT = "/tmp/guide_relight_out.txt"
MAP = "/Game/Maps/M_GuideDemo"
_lines = []


def emit(s):
    _lines.append(str(s))
    unreal.log("[Relight] " + str(s))


def light_comp(actor):
    try:
        comps = actor.get_components_by_class(unreal.LightComponent)
        return comps[0] if comps else None
    except Exception:
        return None


def make_dir_light(eas, label, pitch, yaw, intensity, cast_shadows, priority):
    old = None
    for a in eas.get_all_level_actors():
        if a.get_actor_label() == label:
            old = a
            break
    if old:
        eas.destroy_actor(old)
    actor = eas.spawn_actor_from_class(
        unreal.DirectionalLight, unreal.Vector(0, 0, 300),
        unreal.Rotator(roll=0.0, pitch=pitch, yaw=yaw))
    if not actor:
        emit("!! 创建失败 " + label)
        return None
    actor.set_actor_label(label)
    lc = light_comp(actor)
    if lc:
        lc.set_mobility(unreal.ComponentMobility.MOVABLE)
        for prop, val in (("intensity", intensity),
                          ("cast_shadows", cast_shadows),
                          ("forward_shading_priority", priority),
                          ("use_temperature", False)):
            try:
                lc.set_editor_property(prop, val)
            except Exception as e:
                emit("  属性 %s 设置失败：%s" % (prop, e))
    emit("%-16s pitch=%-4d yaw=%-4d I=%-4s shadow=%s prio=%d" % (
        label, pitch, yaw, intensity, cast_shadows, priority))
    return actor


try:
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    les.load_level(MAP)
    emit("地图已加载")

    # 删旧的 5 盏方向光（Sun/FillA/B/C/FaceKey）
    removed = 0
    for a in list(eas.get_all_level_actors()):
        if a and a.get_actor_label() in ("GuideDemoSun", "GuideDemoFillA",
                                         "GuideDemoFillB", "GuideDemoFillC",
                                         "GuideDemoFaceKey"):
            eas.destroy_actor(a)
            removed += 1
    emit("已删除旧方向光 %d 盏" % removed)

    # 三点布光
    make_dir_light(eas, "GuideDemoKey", -25.0, -70.0, 5.0, True, 2)
    make_dir_light(eas, "GuideDemoFill", -15.0, -110.0, 2.2, False, 1)
    make_dir_light(eas, "GuideDemoRim", -30.0, 80.0, 4.5, False, 0)

    # 复核剩余方向光数量
    dirs = [a for a in eas.get_all_level_actors()
            if a.get_class().get_name() == "DirectionalLight"]
    emit("现存方向光 %d 盏（应=3）" % len(dirs))

    les.save_current_level()
    ok = unreal.EditorAssetLibrary.save_asset(MAP, False)
    emit("save_asset 强制保存=%s" % ok)
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
print("DONE")
