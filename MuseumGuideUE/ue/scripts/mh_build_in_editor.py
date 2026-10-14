"""最终构建（完整编辑器版）—— TextureGraph 需要 Metal RHI，命令行 NullRHI 下无法烘焙。

绑定与纹理源已在上一步（mh_rig_and_build.py，Cmd 会话）完成并保存进资产，
本脚本只做 Build。若 CanBuild=False 则当场补跑绑定+纹理。

运行：
    UnrealEditor <uproject> -ExecutePythonScript="<此文件>" -unattended -nosplash
结果写 /tmp/mh_build_editor_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_build_editor_out.txt"
CHAR_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide"
BUILD_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built"

_buf = []


def emit(line=""):
    _buf.append(str(line))


def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")


lib = unreal.EditorAssetLibrary
sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)


def main():
    emit("== 最终构建（完整编辑器 / Metal RHI）==")

    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    reg.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)

    character = unreal.load_asset(CHAR_PATH)
    if character is None:
        raise RuntimeError("角色资产未找到")
    emit("   角色 = " + character.get_path_name())

    if not sub.try_add_object_to_edit(character):
        raise RuntimeError("无法进入编辑态")
    emit("   已进入编辑态")

    try:
        can = sub.can_build_meta_human(character, True)
        emit(f"   CanBuild = {can}")
        if not can:
            # 补跑绑定与纹理（完整编辑器内，登录态可用）
            emit("   → 补跑 AutoRigging + TextureSources")
            rp = unreal.MetaHumanCharacterAutoRiggingRequestParams()
            rp.rig_type = unreal.MetaHumanRigType.JOINTS_AND_BLEND_SHAPES
            rp.blocking = True
            rp.report_progress = False
            sub.request_auto_rigging(character, rp)
            emit("   绑定完成")
            tp = unreal.MetaHumanCharacterTextureRequestParams()
            tp.blocking = True
            tp.report_progress = False
            sub.request_texture_sources(character, tp)
            emit("   纹理源完成")
            can = sub.can_build_meta_human(character, True)
            emit(f"   CanBuild 复查 = {can}")
            if not can:
                raise RuntimeError("补跑后仍未就绪")

        emit("-- BuildMetaHuman（Cinematic）--")
        bp = unreal.MetaHumanCharacterEditorBuildParameters()
        bp.pipeline_type = unreal.MetaHumanDefaultPipelineType.CINEMATIC
        bp.absolute_build_path = BUILD_PATH
        bp.name_override = "MH_MuseumGuide"
        for nm in ("b_enable_wardrobe_item_validation", "enable_wardrobe_item_validation"):
            try:
                bp.set_editor_property(nm, True)
                break
            except Exception:
                continue
        sub.build_meta_human(character, bp)
        emit("   build_meta_human 返回")
    finally:
        try:
            if sub.is_object_added_for_editing(character):
                sub.remove_object_to_edit(character)
        except Exception:
            pass

    emit("-- 产物清单 --")
    if lib.does_directory_exist(BUILD_PATH):
        assets = lib.list_assets(BUILD_PATH, recursive=True, include_folder=False)
        emit(f"   共 {len(assets)} 个资产")
        for a in assets[:100]:
            emit(f"   {a}")
        lib.save_directory(BUILD_PATH, only_if_is_dirty=True)
        emit("   已保存")
    else:
        emit("   ⚠ 产物目录不存在（构建失败，查日志 MetaHuman: Error）")

    emit("")
    emit("== 完成 ==")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit("")
        emit("!!! 未捕获异常 !!!")
        emit(traceback.format_exc())
    finally:
        flush()
        unreal.SystemLibrary.quit_editor()
