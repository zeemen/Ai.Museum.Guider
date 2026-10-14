# -*- coding: utf-8 -*-
"""mh_rebake_sync.py —— 同步重烘 MetaHuman 头部纹理（commandlet 可跑）：
阻塞式请求纹理源 -> 重新 build -> 保存 -> 导出 T_Head_BC 验证。
用法：UnrealEditor PROJ -run=pythonscript -script=本文件 -nosplash -unattended -nopause
"""
import unreal
import traceback

OUT = "/tmp/mh_rebake_sync_out.txt"
CHAR = "/Game/Characters/MetaHumans/MH_MuseumGuide"
BUILD = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built"

_buf = []
def emit(s=""):
    _buf.append(str(s))
    unreal.log("[RebakeSync] " + str(s))

try:
    sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
    lib = unreal.EditorAssetLibrary
    ch = unreal.load_asset(CHAR)
    if ch is None:
        raise RuntimeError("角色资产缺失")
    if not sub.try_add_object_to_edit(ch):
        raise RuntimeError("无法进入编辑态")
    emit("已进入编辑态")

    p = unreal.MetaHumanCharacterTextureRequestParams()
    p.set_editor_property("blocking", True)
    p.set_editor_property("report_progress", False)
    sub.request_texture_sources(ch, p)
    emit("阻塞式纹理源请求完成")

    can = sub.can_build_meta_human(ch, True)
    emit("CanBuild=%s" % can)
    bp = unreal.MetaHumanCharacterEditorBuildParameters()
    bp.pipeline_type = unreal.MetaHumanDefaultPipelineType.CINEMATIC
    bp.absolute_build_path = BUILD
    bp.name_override = "MH_MuseumGuide"
    sub.build_meta_human(ch, bp)
    emit("build_meta_human 完成")

    try:
        sub.remove_object_to_edit(ch)
    except Exception:
        pass
    lib.save_directory(BUILD, only_if_is_dirty=True)
    lib.save_asset(CHAR, only_if_is_dirty=False)
    emit("已保存")

    # 验证：导出新 T_Head_BC
    tex = unreal.load_asset(BUILD + "/MH_MuseumGuide/Face/Baked/T_Head_BC")
    if tex is not None:
        unreal.AssetToolsHelpers.get_asset_tools().export_assets(
            [BUILD + "/MH_MuseumGuide/Face/Baked/T_Head_BC"], "/tmp/mh_tex_rebake")
        emit("T_Head_BC 已导出到 /tmp/mh_tex_rebake 供查验")
    emit("== 完成 ==")
except Exception:
    emit(traceback.format_exc())
    emit("== 失败 ==")
finally:
    with open(OUT, "w") as f:
        f.write("\n".join(_buf) + "\n")
