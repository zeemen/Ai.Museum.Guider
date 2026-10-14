"""渲染两个候选 MetaHuman 对比图（基于 v5 验证过的管线）。

A = MH_MuseumGuide    （Sook-ja 基底）
B = MH_MuseumGuide_B  （Aera 基底，对照）
每个角色出：face（正脸特写）+ full_front（全身正面）。

输出：<工程>/Saved/MH_Preview/{A,B}_*.png
结果写 /tmp/mh_render_out.txt
"""

import unreal
import math
import os
import traceback

OUT = "/tmp/mh_render_out.txt"
SAVE_DIR = "/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman/MuseumGuideUE/Saved/MH_Preview"
SIZE = 1024
CHARS = [
    ("A", "/Game/Characters/MetaHumans/MH_MuseumGuide"),
    ("B", "/Game/Characters/MetaHumans/MH_MuseumGuide_B"),
]
SHOTS = [
    ("face",       62,  26, 90, 4, 0.925),
    ("full_front", 330, 42, 90, 0, 0.52),
]

_buf = []


def emit(line=""):
    _buf.append(str(line))


def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")


def aim(cap_actor, origin, extent, dist, fov, azim_deg, elev_deg, height_frac):
    target_z = origin.z - extent.z + extent.z * 2.0 * height_frac
    target = unreal.Vector(origin.x, origin.y, target_z)
    az = math.radians(azim_deg)
    el = math.radians(elev_deg)
    loc = unreal.Vector(
        target.x + dist * math.cos(el) * math.cos(az),
        target.y + dist * math.cos(el) * math.sin(az),
        target.z + dist * math.sin(el),
    )
    comp = cap_actor.get_editor_property("capture_component2d")
    comp.set_editor_property("fov_angle", float(fov))
    cap_actor.set_actor_location(loc, False, False)
    dx, dy, dz = target.x - loc.x, target.y - loc.y, target.z - loc.z
    length = math.sqrt(dx * dx + dy * dy + dz * dz)
    yaw_to = math.degrees(math.atan2(dy, dx))
    pitch_to = math.degrees(math.asin(max(-1.0, min(1.0, dz / length))))
    cap_actor.set_actor_rotation(unreal.Rotator(pitch=pitch_to, yaw=yaw_to, roll=0), False)


def make_light(world):
    out = []
    for (pitch, yaw, inten) in [(-30, 20, 5.0), (-30, 200, 5.0), (-10, 110, 3.0)]:
        d = unreal.EditorLevelLibrary.spawn_actor_from_class(
            unreal.DirectionalLight, unreal.Vector(0, 0, 0))
        d.set_actor_rotation(unreal.Rotator(pitch=pitch, yaw=yaw, roll=0), False)
        comp = d.get_editor_property("light_component")
        comp.set_editor_property("intensity", float(inten))
        comp.set_editor_property("light_color", unreal.Color(255, 250, 245, 255))
        out.append(d)
    sky = unreal.EditorLevelLibrary.spawn_actor_from_class(
        unreal.SkyLight, unreal.Vector(0, 0, 0))
    sky_comp = sky.get_editor_property("light_component")
    sky_comp.set_editor_property("intensity", 8.0)
    try:
        sky_comp.recapture_sky()
    except Exception as e:
        emit("   recapture_sky 失败（不致命）：" + str(e))
    out.append(sky)
    return out


def main():
    emit("== 渲染双候选对比 ==")

    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    try:
        ok = les.new_level_from_template(
            "/Game/Maps/MH_PreviewMap", "/Engine/Maps/Templates/Template_Default")
        emit(f"   新建关卡 -> {ok}")
    except Exception as e:
        emit("   新建关卡失败（继续用当前世界）：" + str(e)[:100])

    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    lights = make_light(world)
    emit(f"   已布 {len(lights)} 盏灯")

    sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
    os.makedirs(SAVE_DIR, exist_ok=True)

    caps = []           # (prefix, tag, cap_actor, rt)
    actors = []
    in_edit = []
    for (prefix, char_path) in CHARS:
        character = unreal.load_asset(char_path)
        if character is None:
            emit(f"   ⚠ [{prefix}] 资产未找到：{char_path}")
            continue
        try:
            character.set_editor_property(
                "preview_material_type", unreal.MetaHumanCharacterSkinPreviewMaterial.SKIN)
        except Exception:
            pass
        if not sub.try_add_object_to_edit(character):
            emit(f"   ⚠ [{prefix}] 无法进入编辑态")
            continue
        # 预览组装已在 mh_refresh.py（Cmd 会话）完成并保存，此处直接用
        # spawn 必须在编辑态内进行（v5 已验证），退出编辑态放 spawn 之后
        actor = sub.spawn_meta_human_actor(character=character)
        if actor is None:
            emit(f"   ⚠ [{prefix}] spawn 失败")
            continue
        if sub.is_object_added_for_editing(character):
            sub.remove_object_to_edit(character)
        # 错开出生点：A 在 y=-150，B 在 y=+150（避免重叠）
        actor.set_actor_location(
            unreal.Vector(0, -150.0 if prefix == "A" else 150.0, 0), False, False)
        actors.append(actor)
        origin, extent = actor.get_actor_bounds(False)
        if extent.z < 50:
            origin = unreal.Vector(0, 0, 85)
            extent = unreal.Vector(35, 35, 85)
        emit(f"   [{prefix}] {char_path}  extent.z={extent.z:.0f}")

        for (tag, dist, fov, az, el, hf) in SHOTS:
            ca = unreal.EditorLevelLibrary.spawn_actor_from_class(
                unreal.SceneCapture2D, unreal.Vector(0, 0, 0))
            cap = ca.get_editor_property("capture_component2d")
            rt_i = unreal.RenderingLibrary.create_render_target2d(
                world, SIZE, SIZE, unreal.TextureRenderTargetFormat.RTF_RGBA8,
                unreal.LinearColor(0, 0, 0, 1))
            cap.set_editor_property("capture_source", unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
            cap.set_editor_property("texture_target", rt_i)
            aim(ca, origin, extent, dist, fov, az, el, hf)
            caps.append((prefix, tag, ca, rt_i))
            emit(f"   [{prefix}] 机位 {tag} 就绪")

    # ------------- tick 驱动导出 -------------
    st = {"ticks": 0}

    def finish():
        try:
            unreal.unregister_slate_post_tick_callback(handle)
        except Exception:
            pass
        for (_, _, ca, _) in caps:
            try:
                ca.destroy_actor()
            except Exception:
                pass
        for a in actors:
            try:
                a.destroy_actor()
            except Exception:
                pass
        for character in in_edit:
            try:
                if sub.is_object_added_for_editing(character):
                    sub.remove_object_to_edit(character)
            except Exception:
                pass
        emit("")
        emit("== 完成 ==")
        flush()
        unreal.SystemLibrary.quit_editor()

    def tick(ignored):
        st["ticks"] += 1
        try:
            emit(f"   tick {st['ticks']}: 导出 {len(caps)} 张")
            for (prefix, tag, ca, rt_i) in caps:
                fname = f"{prefix}_{tag}.png"
                try:
                    unreal.RenderingLibrary.export_render_target(world, rt_i, SAVE_DIR, fname)
                except Exception as e:
                    emit(f"   导出异常 {fname}: {str(e)[:80]}")
                pth = os.path.join(SAVE_DIR, fname)
                emit(f"   {prefix}_{tag:11s} -> {os.path.getsize(pth) if os.path.exists(pth) else -1} bytes")
            flush()
            if st["ticks"] >= 3:
                finish()
        except Exception:
            emit(traceback.format_exc())
            flush()
            finish()

    handle = unreal.register_slate_post_tick_callback(tick)
    flush()


if __name__ == "__main__":
    try:
        main()
        flush()
    except Exception:
        emit("")
        emit("!!! 未捕获异常 !!!")
        emit(traceback.format_exc())
        flush()
        unreal.SystemLibrary.quit_editor()
