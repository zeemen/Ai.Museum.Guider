"""guide_shot_gameview.py —— 以游戏机位离屏拍摄 M_GuideDemo（灯光校准 + 持久化 + 口型对比）
流程（完整编辑器，非 Cmd；编辑器脚本后只活 3~4 tick，全部动作压在前 3 tick）：
  1) 加载 M_GuideDemo，校准灯光（已验证配置）+ recapture_sky + 保存地图
  2) t=2 拍 game_rest.png，并写入「张嘴+微笑」形态键
  3) t=3 拍 game_talk.png，退出
结果写 /tmp/guide_shot_out.txt
"""
import unreal
import os
import traceback

OUT = "/tmp/guide_shot_out.txt"
SAVE_DIR = "/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman/MuseumGuideUE/Saved/MH_Preview"
MAP = "/Game/Maps/M_GuideDemo"
W, H = 1280, 720
FOV = 90.0          # DefaultPawn 相机默认水平 FOV，与 -game 一致
# 机位可调（环境变量），默认正对脸部略拉远
CAM_DIST = float(os.environ.get("MH_CAM_DIST", "160"))
CAM_ZOFF = float(os.environ.get("MH_CAM_ZOFF", "10"))    # 相对脸高的偏移
CAM_PITCH = float(os.environ.get("MH_CAM_PITCH", "-8"))  # 略下俯

_buf = []


def emit(s=""):
    _buf.append(str(s))
    unreal.log("[GuideShot] " + str(s))


def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")


# 模拟一次「啊」的口型 + 微笑
TALK_MORPHS = [
    ("head_lod0_mesh__jaw_open", 0.55),
    ("head_lod0_mesh__mouth_cornerPull_left", 0.45),
    ("head_lod0_mesh__mouth_cornerPull_right", 0.45),
]


def light_comp(actor):
    comps = actor.get_components_by_class(unreal.LightComponent)
    return comps[0] if comps else None


def calibrate_lights(world, eas):
    """布光（三灯法 + 正脸补光）+ recapture_sky；全部打 GuideDemo 前缀固化进地图"""
    made = []
    # 防累积：先删旧的补光灯
    for a in eas.get_all_level_actors():
        lbl = a.get_actor_label()
        if lbl.startswith(("GuideDemoFill", "GuideDemoFaceKey")):
            eas.destroy_actor(a)
    for (pitch, yaw, inten, tag) in [(-30, 20, 5.0, "FillA"), (-30, 200, 5.0, "FillB"),
                                     (-10, 110, 3.0, "FillC"), (-12, -90, 6.0, "FaceKey")]:
        d = eas.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(0, 0, 0))
        d.set_actor_rotation(unreal.Rotator(roll=0.0, pitch=pitch, yaw=yaw), False)
        d.set_actor_label("GuideDemo" + tag)
        lc = light_comp(d)
        if lc:
            lc.set_editor_property("intensity", float(inten))
            lc.set_editor_property("light_color", unreal.Color(255, 250, 245, 255))
        made.append(d)

    # 场景自带天光：提亮 + 重捕天空（把校准结果存进地图，-game 也受益）
    for a in eas.get_all_level_actors():
        if a.get_actor_label() == "GuideDemoSkyLight":
            sc = light_comp(a)
            if sc:
                sc.set_editor_property("intensity", 8.0)
                sc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
                try:
                    sc.recapture_sky()
                    emit("天光已重新捕捉")
                except Exception as e:
                    emit("recapture_sky 失败：" + str(e)[:80])
    emit("布光完成：%d 盏（含正脸补光 FaceKey）" % len(made))
    return made


def main():
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    ues = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)

    if not unreal.EditorAssetLibrary.does_asset_exist(MAP):
        raise RuntimeError("地图不存在：" + MAP)
    les.load_level(MAP)
    emit("地图已加载：" + MAP)
    world = ues.get_editor_world()

    calibrate_lights(world, eas)

    actors = list(eas.get_all_level_actors())

    # 机位：以导览员为锚点（4 方位机位见下；PlayerStart 同步推迟到确定正面后）
    guide = None
    for a in actors:
        if a.get_actor_label().startswith("BP_MH_MuseumGuide"):
            guide = a
            break
    gpos = guide.get_actor_location() if guide else unreal.Vector(0, 0, 92)

    # 导览员脸部
    face_mesh = None
    for a in actors:
        for c in a.get_components_by_class(unreal.SkeletalMeshComponent):
            if c.get_name() == "Face":
                face_mesh = c
    emit("脸部网格：" + (face_mesh.get_name() if face_mesh else "未找到（跳过口型）"))

    # ---- 4 方位机位（东南西北，一次确定正面朝向与构图） ----
    import math
    face_h = gpos.z + 168.0 * 0.42
    look_z = face_h + 8.0
    DIST = float(os.environ.get("MH_CAM_DIST", "170"))
    caps = []
    for tag, (dx, dy) in [("N", (0, DIST)), ("S", (0, -DIST)),
                          ("E", (DIST, 0)), ("W", (-DIST, 0))]:
        loc = unreal.Vector(gpos.x + dx, gpos.y + dy, look_z)
        ca = eas.spawn_actor_from_class(unreal.SceneCapture2D, loc, unreal.Rotator())
        cap = ca.get_editor_property("capture_component2d")
        cap.set_editor_property("capture_source", unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
        rt = unreal.RenderingLibrary.create_render_target2d(
            world, 1024, 576, unreal.TextureRenderTargetFormat.RTF_RGBA8,
            unreal.LinearColor(0, 0, 0, 1))
        cap.set_editor_property("texture_target", rt)
        cap.set_editor_property("fov_angle", 90.0)
        ca.set_actor_location(loc, False, False)
        tx, ty, tz = gpos.x - loc.x, gpos.y - loc.y, face_h - loc.z
        ln = math.sqrt(tx * tx + ty * ty + tz * tz)
        yaw = math.degrees(math.atan2(ty, tx))
        pitch = math.degrees(math.asin(max(-1.0, min(1.0, tz / ln))))
        ca.set_actor_rotation(unreal.Rotator(roll=0.0, pitch=pitch, yaw=yaw), False)
        caps.append((tag, ca, rt))
        emit("机位 %s loc=(%.0f,%.0f,%.0f) yaw=%.0f pitch=%.0f"
             % (tag, loc.x, loc.y, loc.z, yaw, pitch))

    # PlayerStart 定稿：正面（N，+Y 侧）半身机位，随地图保存供 -game 使用
    cam_loc = unreal.Vector(gpos.x, gpos.y + 110.0, face_h + 5.0)
    cam_rot = unreal.Rotator(roll=0.0, pitch=-5.0, yaw=-90.0)
    for a in eas.get_all_level_actors():
        if a.get_actor_label().startswith("GuideDemoCam"):
            a.set_actor_location(cam_loc, False, False)
            a.set_actor_rotation(cam_rot, False)
            emit("PlayerStart 已定稿：正面 dist=110，pitch=-5")
            break
    les.save_current_level()
    emit("地图已保存（含灯光校准与机位）")

    def shoot_all(prefix):
        for (tag, ca, rt) in caps:
            try:
                ca.get_editor_property("capture_component2d").capture_scene()
            except Exception as e:
                emit("  capture 异常 %s: %s" % (tag, str(e)[:70]))
            name = "game_%s_%s.png" % (prefix, tag)
            unreal.RenderingLibrary.export_render_target(world, rt, SAVE_DIR, name)
            p = os.path.join(SAVE_DIR, name)
            emit("  导出 %s -> %d bytes" % (name, os.path.getsize(p) if os.path.exists(p) else -1))

    def finish():
        try:
            unreal.unregister_slate_post_tick_callback(h)
        except Exception:
            pass
        for (_, ca, _) in caps:
            try:
                ca.destroy_actor()
            except Exception:
                pass
        emit("== 完成 ==")
        flush()
        unreal.SystemLibrary.quit_editor()

    st = {"t": 0}

    def tick(_):
        st["t"] += 1
        try:
            if st["t"] == 1:
                shoot_all("rest")
            elif st["t"] == 2:
                if face_mesh:
                    for n, v in TALK_MORPHS:
                        try:
                            face_mesh.set_morph_target(unreal.Name(n), float(v))
                            emit("  写形态键 %s=%.2f" % (n, v))
                        except Exception as e:
                            emit("  写形态键失败 %s: %s" % (n, str(e)[:70]))
            elif st["t"] == 3:
                shoot_all("talk")
                finish()
        except Exception:
            emit(traceback.format_exc())
            flush()
            finish()

    h = unreal.register_slate_post_tick_callback(tick)
    flush()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit("!!! 未捕获异常 !!!")
        emit(traceback.format_exc())
        flush()
        unreal.SystemLibrary.quit_editor()
