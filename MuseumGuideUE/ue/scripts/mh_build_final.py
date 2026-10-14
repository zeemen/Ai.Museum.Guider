"""最终构建：生成骨骼绑定的成品 MetaHuman 资产（Cinematic 管线）。

前提（都已在前面验证）：
  - MH_MuseumGuide = Aera 基底 + 168cm + 黑 bob，assemble 状态已保存
  - 源码注释：build 过程是同步的，可在 PythonScript commandlet 里跑完

产出：/Game/Characters/MetaHumans/MH_MuseumGuide_Built/ 下的
  SkeletalMesh / AnimBlueprint / Blueprint / 物理资产等成品。
结果写 /tmp/mh_buildfinal_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_buildfinal_out.txt"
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
    emit("== MetaHuman 最终构建（Cinematic）==")

    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    reg.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)

    character = unreal.load_asset(CHAR_PATH)
    if character is None:
        raise RuntimeError("角色资产未找到：" + CHAR_PATH)
    emit("   角色 = " + character.get_path_name())

    # 编辑态先于 CanBuild：进入编辑态才会加载角色数据
    if not sub.try_add_object_to_edit(character):
        raise RuntimeError("无法进入编辑态（build 要求角色处于编辑态）")
    emit("   已进入编辑态")

    # 构建前自检
    # Python 只暴露 bool 版（带 bInLogError，失败原因会打进日志）
    can = sub.can_build_meta_human(character, True)
    emit(f"   CanBuild = {can}" + ("" if can else "（原因见日志 LogMetaHumanCharacterEditor）"))
    if not can:
        raise RuntimeError("角色未就绪")

    try:
        params = unreal.MetaHumanCharacterEditorBuildParameters()
        params.pipeline_type = unreal.MetaHumanDefaultPipelineType.CINEMATIC
        # Cinematic 类型下 quality 不参与，保持默认
        params.absolute_build_path = BUILD_PATH
        params.name_override = "MH_MuseumGuide"
        params.b_enable_wardrobe_item_validation = True
        emit(f"   参数：pipeline={params.pipeline_type}  path={BUILD_PATH}")

        sub.build_meta_human(character, params)
        emit("   build_meta_human 调用返回（同步）")
    finally:
        try:
            if sub.is_object_added_for_editing(character):
                sub.remove_object_to_edit(character)
        except Exception:
            pass

    # 构建产物清点
    emit("")
    emit("-- 产物清单 --")
    if lib.does_directory_exist(BUILD_PATH):
        assets = lib.list_assets(BUILD_PATH, recursive=True, include_folder=False)
        emit(f"   共 {len(assets)} 个资产")
        for a in assets[:60]:
            cls = lib.get_asset_class(str(a)) if hasattr(lib, "get_asset_class") else "?"
            emit(f"   {a}   [{cls}]")
        # 保存全部
        lib.save_directory(BUILD_PATH, only_if_is_dirty=True)
        emit("   已保存产物目录")
    else:
        emit("   ⚠ 产物目录不存在，构建可能失败（查引擎日志 LogMetaHumanCharacterEditor）")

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
