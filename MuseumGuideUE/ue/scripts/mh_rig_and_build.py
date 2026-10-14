"""自动绑定（云服务）+ 最终构建 一条龙。

流程：
  1) try_add_object_to_edit（编辑态内加载数据）
  2) RequestAutoRigging(RigType=JointsAndBlendShapes, bBlocking=True)
     —— 云服务，需要 Epic 登录态；JointsAndBlendShapes = 关节+表情混合形状
  3) CanBuild 复查
  4) BuildMetaHuman（Cinematic，同步）
  5) 保存产物

结果写 /tmp/mh_rigbuild_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_rigbuild_out.txt"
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
    emit("== 自动绑定 + 最终构建 ==")

    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    reg.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)

    character = unreal.load_asset(CHAR_PATH)
    if character is None:
        raise RuntimeError("角色资产未找到")
    emit("   角色 = " + character.get_path_name())

    if not sub.try_add_object_to_edit(character):
        raise RuntimeError("无法进入编辑态")
    emit("   已进入编辑态")

    # 1) 自动绑定（云，阻塞）
    emit("-- [1] RequestAutoRigging（阻塞等待云端）--")
    params = unreal.MetaHumanCharacterAutoRiggingRequestParams()
    params.rig_type = unreal.MetaHumanRigType.JOINTS_AND_BLEND_SHAPES
    params.blocking = True
    params.report_progress = False
    sub.request_auto_rigging(character, params)
    emit("   request_auto_rigging 返回")

    # 1.5) 纹理源生成（上一轮报错 missing textures 的解）
    emit("-- [1.5] RequestTextureSources（阻塞）--")
    tp = unreal.MetaHumanCharacterTextureRequestParams()
    tp.blocking = True
    tp.report_progress = False
    sub.request_texture_sources(character, tp)
    emit("   request_texture_sources 返回")

    # 固化绑定与纹理（失败重试时不必重来）
    lib.save_asset(CHAR_PATH, only_if_is_dirty=True)
    emit("   角色资产已保存")

    # 2) CanBuild 复查
    can = sub.can_build_meta_human(character, True)
    emit(f"   CanBuild = {can}")
    if not can:
        raise RuntimeError("绑定后仍未就绪（原因见日志）")

    # 3) 最终构建（同步）
    emit("-- [2] BuildMetaHuman（Cinematic）--")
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

    # 4) 退出编辑态
    try:
        if sub.is_object_added_for_editing(character):
            sub.remove_object_to_edit(character)
    except Exception:
        pass

    # 5) 产物清点
    emit("-- [3] 产物清单 --")
    if lib.does_directory_exist(BUILD_PATH):
        assets = lib.list_assets(BUILD_PATH, recursive=True, include_folder=False)
        emit(f"   共 {len(assets)} 个资产")
        for a in assets[:80]:
            emit(f"   {a}")
        lib.save_directory(BUILD_PATH, only_if_is_dirty=True)
        emit("   已保存")
    else:
        emit("   ⚠ 产物目录不存在（构建失败，查 LogMetaHumanCharacterEditor）")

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
