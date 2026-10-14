"""双候选对比构建：Sook-ja vs Aera 基底，选更贴近参考图的脸。

参考图特征（jimeng-2026-09-27-5344/5193）：
  东亚女性 · 25-35 岁 · 柔和圆润脸型 · 温和微笑（眼微眯）
  身材纤细、肩窄 · 黑短直发 bob · 目标身高 168cm

策略：
  1. MH_MuseumGuide_B  <- 现有 Aera 基底资产改名保留（对照）
  2. MH_MuseumGuide    <- 新建，Sook-ja 基底（女性化 +0.79、肩宽 26cm，
                          与参考图的窄肩柔美体型更接近）
  两者都做：身高约束 168cm + WI_Hair_M_BobStraight 黑发。
  渲染后人工（或视觉）对比正脸，选优后删掉落选者。

结果写 /tmp/mh_build_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_build_out.txt"

TARGET = "/Game/Characters/MetaHumans/MH_MuseumGuide"
TARGET_B = "/Game/Characters/MetaHumans/MH_MuseumGuide_B"

BASE_SOOKJA = "/MetaHumanCharacter/Optional/Presets/Sook-ja.Sook-ja"
TARGET_HEIGHT_CM = 168.0
HAIR_ITEM = "/MetaHumanCharacter/Optional/Grooms/Bindings/Hair/WI_Hair_M_BobStraight.WI_Hair_M_BobStraight"
HAIR_MELANIN = 1.0
HAIR_REDNESS = 0.0

_buf = []


def emit(line=""):
    _buf.append(str(line))


def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")


def step(i, title):
    emit("")
    emit(f"---- [{i}] {title} ----")


lib = unreal.EditorAssetLibrary
sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)


def build_from_preset(base_preset, target_path, tag):
    emit(f"   [{tag}] 基底 = {base_preset}  ->  {target_path}")
    ok = lib.duplicate_asset(base_preset, target_path)
    if not ok:
        raise RuntimeError(f"[{tag}] duplicate 失败")
    character = unreal.load_asset(target_path)

    if not sub.try_add_object_to_edit(character):
        raise RuntimeError(f"[{tag}] 无法进入编辑态")
    try:
        # 身高约束
        cons = sub.get_body_constraints(character)
        cmap = {str(c.name).lower().replace(" ", "_"): c for c in cons}
        cmap["height"].is_active = True
        cmap["height"].target_measurement = TARGET_HEIGHT_CM
        sub.set_body_constraints(character, list(cmap.values()))
        sub.commit_body_state(character)
        emit(f"   [{tag}] height = {TARGET_HEIGHT_CM}（激活）")

        # 发型
        hair = unreal.load_asset(HAIR_ITEM)
        if hair is None:
            raise RuntimeError(f"[{tag}] 发型资产加载失败")
        coll = character.internal_collection
        item_key = coll.try_add_item_from_wardrobe_item("Hair", hair)
        if item_key is None:
            raise RuntimeError(f"[{tag}] try_add_item_from_wardrobe_item 返回 None")
        sel = unreal.MetaHumanPipelineSlotSelection(slot_name="Hair", selected_item=item_key)
        coll.default_instance.try_add_slot_selection(sel)
        emit(f"   [{tag}] 发型 = WI_Hair_M_BobStraight")

        # 组装预览（触发本地纹理合成）
        sub.assemble_for_preview(character=character)
        emit(f"   [{tag}] assemble_for_preview 完成")

        # 发色全黑
        try:
            ipath = unreal.MetaHumanPaletteItemPath(item_key=item_key)
            params = coll.default_instance.get_instance_parameters(item_path=ipath)
            for p in params:
                if p.name == "Melanin":
                    p.set_float(value=HAIR_MELANIN)
                elif p.name == "Redness":
                    p.set_float(value=HAIR_REDNESS)
            emit(f"   [{tag}] 发色 melanin=1.0 redness=0.0")
        except Exception as e:
            emit(f"   [{tag}] 发色调整失败（不致命）：{str(e)[:80]}")

    finally:
        try:
            if sub.is_object_added_for_editing(character):
                sub.remove_object_to_edit(character)
        except Exception:
            pass
        lib.save_asset(target_path, only_if_is_dirty=False)
        emit(f"   [{tag}] saved")
    return character


def main():
    emit("== 双候选构建（Sook-ja 主选 / Aera 对照）==")

    step(1, "刷新资产注册表")
    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    reg.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)
    emit("   done")

    step(2, "把现有 Aera 版改名为 B（对照）")
    if lib.does_asset_exist(TARGET_B):
        lib.delete_asset(TARGET_B)
        emit(f"   旧 B 已删除")
    if lib.does_asset_exist(TARGET):
        ok = lib.rename_asset(TARGET, TARGET_B)
        emit(f"   rename -> {ok}  ({TARGET} -> {TARGET_B})")
    else:
        emit("   当前无 MH_MuseumGuide，直接构建")

    step(3, "构建主选：Sook-ja 基底")
    try:
        build_from_preset(BASE_SOOKJA, TARGET, "Sook-ja")
    except Exception:
        emit("   主选构建失败！回退：恢复 Aera 版")
        emit(traceback.format_exc())
        if lib.does_asset_exist(TARGET_B):
            lib.rename_asset(TARGET_B, TARGET)
            emit("   已恢复")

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
