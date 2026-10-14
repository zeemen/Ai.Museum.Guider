"""定稿：删除 Sook-ja 实验资产，Aera 版(B) 升级为 MH_MuseumGuide。"""
import unreal
import traceback

OUT = "/tmp/mh_final_out.txt"
_buf = []
def emit(l=""): _buf.append(str(l))
def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")

lib = unreal.EditorAssetLibrary
TARGET = "/Game/Characters/MetaHumans/MH_MuseumGuide"
B = "/Game/Characters/MetaHumans/MH_MuseumGuide_B"

try:
    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    reg.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)
    if lib.does_asset_exist(TARGET):
        ok = lib.delete_asset(TARGET)
        emit(f"删除 Sook-ja 实验版 -> {ok}")
    ok = lib.rename_asset(B, TARGET)
    emit(f"Aera 版升级为主资产 -> {ok}")
    # 刷新并保存预览组装状态
    sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
    ch = unreal.load_asset(TARGET)
    if sub.try_add_object_to_edit(ch):
        try:
            sub.assemble_for_preview(character=ch)
            emit("assemble_for_preview 完成")
        finally:
            sub.remove_object_to_edit(ch)
    lib.save_asset(TARGET, only_if_is_dirty=False)
    emit("saved")
    emit("== 完成 ==")
except Exception:
    emit(traceback.format_exc())
finally:
    flush()
