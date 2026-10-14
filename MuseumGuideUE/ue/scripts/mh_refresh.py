"""刷新两个候选资产的预览组装（在 Cmd 会话里跑，时间充裕）。

为什么单独一步：渲染会话（完整编辑器）只多活 2~3 个 tick，
来不及等 assemble_for_preview + 纹理合成完成。所以：
  1) 本脚本（UnrealEditor-Cmd）：add to edit → assemble_for_preview → save
  2) 渲染脚本（完整编辑器）：直接 spawn 已组装好的资产出图

结果写 /tmp/mh_refresh_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_refresh_out.txt"
CHARS = [
    ("A(Sook-ja)", "/Game/Characters/MetaHumans/MH_MuseumGuide"),
    ("B(Aera)  ", "/Game/Characters/MetaHumans/MH_MuseumGuide_B"),
]

_buf = []


def emit(line=""):
    _buf.append(str(line))


def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")


lib = unreal.EditorAssetLibrary
sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)


def main():
    emit("== 刷新候选资产预览组装 ==")
    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    reg.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)

    for (tag, path) in CHARS:
        emit("")
        emit(f"-- {tag}  {path} --")
        if not lib.does_asset_exist(path):
            emit("   ⚠ 资产不存在，跳过")
            continue
        character = unreal.load_asset(path)
        if not sub.try_add_object_to_edit(character):
            emit("   ⚠ 无法进入编辑态，跳过")
            continue
        try:
            sub.assemble_for_preview(character=character)
            emit("   assemble_for_preview 完成")
        except Exception as e:
            emit("   assemble 失败：" + str(e)[:120])
        finally:
            try:
                if sub.is_object_added_for_editing(character):
                    sub.remove_object_to_edit(character)
            except Exception:
                pass
        lib.save_asset(path, only_if_is_dirty=False)
        emit("   saved")

    emit("")
    emit("== 完成 ==")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit(traceback.format_exc())
    finally:
        flush()
