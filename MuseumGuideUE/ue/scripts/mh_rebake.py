# -*- coding: utf-8 -*-
"""mh_rebake.py —— 补齐 MetaHuman 头部烘焙纹理：
1) 进入编辑态；2) request_texture_sources 请求高分辨率纹理源；
3) 等待 180 秒（编辑器 tick 驱动异步处理）；4) 重新 build_meta_human（Cinematic）；
5) 保存产物目录后退出编辑器。
用法：UnrealEditor PROJ -ExecutePythonScript=本文件 -nosplash
验证：导出 T_Head_BC 应为真实人脸贴图而非灰棋盘格。
"""
import unreal
import time
import traceback

OUT = "/tmp/mh_rebake_out.txt"
CHAR = "/Game/Characters/MetaHumans/MH_MuseumGuide"
BUILD = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built"
WAIT_SECONDS = 180.0

_buf = []
def emit(s=""):
    _buf.append(str(s))
    unreal.log("[Rebake] " + str(s))
def flush():
    with open(OUT, "w") as f:
        f.write("\n".join(_buf) + "\n")

def main():
    sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
    lib = unreal.EditorAssetLibrary
    ch = unreal.load_asset(CHAR)
    if ch is None:
        emit("角色资产缺失")
        flush()
        unreal.SystemLibrary.quit_editor()
        return
    if not sub.try_add_object_to_edit(ch):
        emit("无法进入编辑态")
        flush()
        unreal.SystemLibrary.quit_editor()
        return
    emit("已进入编辑态")
    try:
        params = unreal.MetaHumanCharacterTextureRequestParams()
        sub.request_texture_sources(ch, params)
        emit("纹理源请求已发起（等待 %.0f 秒）" % WAIT_SECONDS)
    except Exception as e:
        emit("纹理源请求异常：" + str(e)[:150])

    start = time.time()
    def tick(_):
        try:
            if time.time() - start < WAIT_SECONDS:
                return
            can = sub.can_build_meta_human(ch, True)
            emit("CanBuild=%s" % can)
            bp = unreal.MetaHumanCharacterEditorBuildParameters()
            bp.pipeline_type = unreal.MetaHumanDefaultPipelineType.CINEMATIC
            bp.absolute_build_path = BUILD
            bp.name_override = "MH_MuseumGuide"
            bp.b_enable_wardrobe_item_validation = True
            t0 = time.time()
            sub.build_meta_human(ch, bp)
            emit("build_meta_human 完成，耗时 %.0f 秒" % (time.time() - t0))
        except Exception:
            emit(traceback.format_exc())
        finally:
            try:
                sub.remove_object_to_edit(ch)
            except Exception:
                pass
            try:
                lib.save_directory(BUILD, only_if_is_dirty=True)
                lib.save_asset(CHAR, only_if_is_dirty=False)
                emit("产物与角色已保存")
            except Exception:
                emit(traceback.format_exc())
            emit("== 完成 ==")
            flush()
            unreal.SystemLibrary.quit_editor()

    unreal.register_slate_post_tick_callback(tick)

main()
