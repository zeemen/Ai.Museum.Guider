"""渲染 MetaHuman 预览图（v5 最终版）。

实测结论（都已写进历史日志）：
  - UnrealEditor-Cmd 在 Mac 永远 NullRHI → 必须用完整编辑器
  - capture_every_frame=False + 手动 capture_scene() → 画面全黑（光照未就绪）
    → 保留 every_frame=True（引擎逐帧自动捕获，带完整光照）
  - 同一帧内连续"改位姿+导出"读到的是同一帧 → 导出必须跨 tick
  - -ExecutePythonScript 下编辑器只多活约 2 个 tick → 尽量压缩步骤，
    并用默认模板新建真实关卡（自带光照 + 可能阻止过早退出）

运行：
    UnrealEditor <uproject> -ExecutePythonScript="<此文件>" \
        -unattended -nosplash -stdout
输出：<工程>/Saved/MH_Preview/MH_*.png
"""

import unreal
import math
import os
import traceback

OUT = "/tmp/mh_render_out.txt"
CHAR_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide"
SAVE_DIR = "/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman/MuseumGuideUE/Saved/MH_Preview"
SIZE = 1024
SHOTS = [
    ("face",         62, 26, 90, 4, 0.925),
    ("bust34",      125, 34, 95, 3, 0.80),
    ("full_front",  330, 42, 90, 0, 0.52),
    ("full_profile", 330, 42, 0, 0, 0.52),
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


def export(world, rt, tag):
    fname = f"MH_{tag}.png"
    try:
        unreal.RenderingLibrary.export_render_target(world, rt, SAVE_DIR, fname)
    except Exception as e:
        emit(f"   导出异常 {tag}: {str(e)[:100]}")
    pth = os.path.join(SAVE_DIR, fname)
    emit(f"   {tag:14s} -> {os.path.getsize(pth) if os.path.exists(pth) else -1} bytes")


def make_light(world):
    """对称强光：不依赖人物朝向，避免剪影。"""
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
    emit("== 渲染 MetaHuman 预览 v5 ==")

    character = unreal.load_asset(CHAR_PATH)
    if character is None:
        raise RuntimeError("角色资产未找到")
    emit("   角色 = " + character.get_path_name())
    try:
        character.set_editor_property(
            "preview_material_type", unreal.MetaHumanCharacterSkinPreviewMaterial.CLAY)
        emit("   预览材质 = CLAY（灰模，便于判断脸型）")
    except Exception as e:
        emit("   设 CLAY 失败（继续）：" + str(e)[:80])

    sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
    if not sub.try_add_object_to_edit(character):
        raise RuntimeError("无法进入编辑态")
    emit("   已进入编辑态")

    # 用默认模板新建真实关卡（自带光照，可能也阻止编辑器过早退出）
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    try:
        ok = les.new_level_from_template(
            "/Game/Maps/MH_PreviewMap", "/Engine/Maps/Templates/Template_Default")
        emit(f"   新建关卡 MH_PreviewMap -> {ok}")
    except Exception as e:
        emit("   新建关卡失败（继续用当前世界）：" + str(e)[:100])

    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    emit("   world = " + str(world))
    lights = make_light(world)
    emit(f"   已布 {len(lights)} 盏灯（对称强光）")

    actor = sub.spawn_meta_human_actor(character=character)
    if actor is None:
        raise RuntimeError("spawn_meta_human_actor 返回 None")
    emit("   actor = " + actor.get_name())

    origin, extent = actor.get_actor_bounds(False)
    emit(f"   origin = {origin}")
    emit(f"   extent = {extent}")
    if extent.z < 50:
        origin = unreal.Vector(0, 0, 85)
        extent = unreal.Vector(35, 35, 85)

    os.makedirs(SAVE_DIR, exist_ok=True)

    # 每个机位一个 CameraActor，capture_every_frame 保持默认 True，
    # 引擎会逐帧把 CameraActor 视角渲染进…… 不行，SceneCapture 绑定的是自身位姿。
    # 所以用 SceneCapture2D 且不动它的 every_frame 设置。
    caps = []
    for (tag, dist, fov, az, el, hf) in SHOTS:
        ca = unreal.EditorLevelLibrary.spawn_actor_from_class(
            unreal.SceneCapture2D, unreal.Vector(0, 0, 0))
        cap = ca.get_editor_property("capture_component2d")
        # 每机位独立 RT：共用一个会被"最后一帧覆盖"
        rt_i = unreal.RenderingLibrary.create_render_target2d(
            world, SIZE, SIZE, unreal.TextureRenderTargetFormat.RTF_RGBA8,
            unreal.LinearColor(0, 0, 0, 1))
        cap.set_editor_property("capture_source", unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
        cap.set_editor_property("texture_target", rt_i)
        aim(ca, origin, extent, dist, fov, az, el, hf)
        caps.append((tag, ca, rt_i))
        emit(f"   机位 {tag} 就绪（独立 RT）")
    emit(f"   共 {len(caps)} 个捕获组件（every_frame 默认开启）")

    # ------------- tick 驱动导出：每个 tick 导出一个机位 -------------
    st = {"i": 0, "ticks": 0}

    def finish():
        try:
            unreal.unregister_slate_post_tick_callback(handle)
        except Exception:
            pass
        for tag, ca in caps:
            try:
                ca.destroy_actor()
            except Exception:
                pass
        try:
            if sub.is_object_added_for_editing(character):
                sub.remove_object_to_edit(character)
        except Exception:
            pass
        emit("")
        emit(f"== 完成：{st['i']}/{len(SHOTS)} 张 ==")
        flush()
        unreal.SystemLibrary.quit_editor()

    def tick(ignored):
        st["ticks"] += 1
        try:
            emit(f"   tick {st['ticks']}: 导出全部机位")
            for (tag, ca, rt_i) in caps:
                export(world, rt_i, tag)
            flush()
            if st["ticks"] >= 3:        # 第 1 轮可能偏早，第 2/3 轮覆盖为更稳定帧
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
