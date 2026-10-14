# -*- coding: utf-8 -*-
"""face_shot.py —— 编辑器态给 M_GuideDemo 的脸部拍一张特写（只读，不改地图不布光）。
用途：对照 -game 脸部灰蓝切面问题，验证编辑器里材质是否正常。
用法：UnrealEditor PROJ /Game/Maps/M_GuideDemo -ExecutePythonScript=本文件 -nosplash
输出：/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman/MuseumGuideUE/Saved/MH_Preview/editor_face_N.png
"""
import unreal
import os
import math
import traceback

SAVE_DIR = "/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman/MuseumGuideUE/Saved/MH_Preview"
MAP = "/Game/Maps/M_GuideDemo"
DIST = 140.0

_buf = []
def emit(s=""):
    _buf.append(str(s))
    unreal.log("[FaceShot] " + str(s))

def flush():
    with open("/tmp/face_shot_out.txt", "w") as f:
        f.write("\n".join(_buf) + "\n")

def main():
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    ues = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    les.load_level(MAP)
    world = ues.get_editor_world()

    guide = None
    for a in eas.get_all_level_actors():
        if a.get_actor_label().startswith("BP_MH_MuseumGuide"):
            guide = a
            break
    if guide is None:
        emit("未找到导览员")
        flush()
        unreal.SystemLibrary.quit_editor()
        return
    gpos = guide.get_actor_location()
    face_h = gpos.z + 143.0   # 脸部中心（Face 组件包围盒实测 z≈235）
    loc = unreal.Vector(gpos.x, gpos.y + DIST, face_h)

    ca = eas.spawn_actor_from_class(unreal.SceneCapture2D, loc, unreal.Rotator())
    cap = ca.get_editor_property("capture_component2d")
    cap.set_editor_property("capture_source", unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
    rt = unreal.RenderingLibrary.create_render_target2d(
        world, 1024, 576, unreal.TextureRenderTargetFormat.RTF_RGBA8,
        unreal.LinearColor(0, 0, 0, 1))
    cap.set_editor_property("texture_target", rt)
    cap.set_editor_property("fov_angle", 45.0)
    tz = face_h - loc.z
    pitch = math.degrees(math.asin(tz / DIST))
    ca.set_actor_rotation(unreal.Rotator(roll=0.0, pitch=pitch, yaw=-90.0), False)
    emit("机位 loc=(%.0f,%.0f,%.0f) pitch=%.0f yaw=-90" % (loc.x, loc.y, loc.z, pitch))

    st = {"t": 0}
    def finish():
        try:
            unreal.unregister_slate_post_tick_callback(h)
        except Exception:
            pass
        try:
            ca.destroy_actor()
        except Exception:
            pass
        emit("== 完成 ==")
        flush()
        unreal.SystemLibrary.quit_editor()

    def tick(_):
        st["t"] += 1
        try:
            if st["t"] >= 2:
                cap.capture_scene()
                os.makedirs(SAVE_DIR, exist_ok=True)
                unreal.RenderingLibrary.export_render_target(world, rt, SAVE_DIR, "editor_face_N.png")
                p = os.path.join(SAVE_DIR, "editor_face_N.png")
                emit("导出 %s -> %d bytes" % (p, os.path.getsize(p) if os.path.exists(p) else -1))
                finish()
        except Exception:
            emit(traceback.format_exc())
            flush()
            finish()

    h = unreal.register_slate_post_tick_callback(tick)

main()
