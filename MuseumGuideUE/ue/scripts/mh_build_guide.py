"""生成博物馆导览员 MetaHuman —— 第一阶段（外观组装，不做最终 Build）。

策略：
  1. 引擎自带的 29 个 Preset 是"真人参数化脸"（1394/1397 维非零系数），
     而原 MH_MuseumGuide 只有 133 项非零（≈默认合成脸）——这就是形象不达标的根因。
  2. 因此以 Preset 为基底整体复制成 MH_MuseumGuide，再做最小化定制：
        - 身高约束 168cm（参考设定图）
        - 发型 WI_Hair_M_BobStraight（黑短直发 bob，对齐参考图）
        - 肤色/眼睛/妆容沿用预设（真实人脸起点，先不乱调）
  3. assemble_for_preview 触发本地纹理合成（Core Data 的 ML 模型），
     暂不跑 build_meta_human（那一步生成最终骨骼绑定，等外观确认后再做）。

用法：
    UnrealEditor-Cmd <uproject> -run=pythonscript -script="<此文件>" \
        -unattended -nosplash -nopause -stdout
结果写 /tmp/mh_build_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_build_out.txt"

# ------------------------- 可调参数 ------------------------- #
BASE_PRESET = "/MetaHumanCharacter/Optional/Presets/Aera.Aera"   # 韩系女性，比例匀称
TARGET_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide"
OLD_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide_Old"

TARGET_HEIGHT_CM = 168.0
HAIR_ITEM = "/MetaHumanCharacter/Optional/Grooms/Bindings/Hair/WI_Hair_M_BobStraight.WI_Hair_M_BobStraight"
HAIR_MELANIN = 1.0          # 1.0 = 全黑（参考图为黑发）
HAIR_REDNESS = 0.0

# ------------------------------------------------------------ #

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


def main():
    emit("== 生成博物馆导览员 MetaHuman ==")
    emit(f"   基底预设：{BASE_PRESET}")
    emit(f"   目标资产：{TARGET_PATH}")

    # ------------------------------------------------ #
    step(1, "刷新资产注册表（Optional 内容后装，缓存过期）")
    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    reg.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)
    emit("   done")

    # ------------------------------------------------ #
    step(2, "备份现有资产")
    if lib.does_asset_exist(TARGET_PATH):
        if lib.does_asset_exist(OLD_PATH):
            lib.delete_asset(OLD_PATH)
            emit(f"   旧备份已存在，删除：{OLD_PATH}")
        ok = lib.rename_asset(TARGET_PATH, OLD_PATH)
        emit(f"   rename -> {ok}  ({TARGET_PATH} -> {OLD_PATH})")
        if not ok:
            raise RuntimeError("无法备份现有资产，中止")
    else:
        emit("   目标不存在，无需备份")

    # ------------------------------------------------ #
    step(3, "从预设复制出新角色")
    ok = lib.duplicate_asset(BASE_PRESET, TARGET_PATH)
    emit(f"   duplicate -> {ok}")
    if not ok:
        raise RuntimeError(f"从 {BASE_PRESET} 复制失败")
    character = unreal.load_asset(TARGET_PATH)
    emit(f"   类：{character.get_class().get_name()}")
    emit(f"   路径：{character.get_path_name()}")

    # ------------------------------------------------ #
    step(4, "进入编辑态")
    if not sub.try_add_object_to_edit(character):
        raise RuntimeError("无法进入编辑态")
    emit("   ok")

    try:
        # -------------------------------------------- #
        step(5, "身高约束 168cm")
        cons = sub.get_body_constraints(character)
        cmap = {str(c.name).lower().replace(" ", "_"): c for c in cons}
        emit(f"   约束共 {len(cmap)} 项")
        if "height" not in cmap:
            raise RuntimeError("找不到 height 约束")
        cmap["height"].is_active = True
        cmap["height"].target_measurement = TARGET_HEIGHT_CM
        sub.set_body_constraints(character, list(cmap.values()))
        sub.commit_body_state(character)
        emit(f"   height = {TARGET_HEIGHT_CM}（已激活）")

        # -------------------------------------------- #
        step(6, "设置发型（黑短直发 bob）")
        hair = unreal.load_asset(HAIR_ITEM)
        if hair is None:
            raise RuntimeError("发型资产加载失败：" + HAIR_ITEM)
        emit(f"   发型类：{hair.get_class().get_name()}")
        coll = character.internal_collection
        item_key = coll.try_add_item_from_wardrobe_item("Hair", hair)
        if item_key is None:
            raise RuntimeError("try_add_item_from_wardrobe_item 返回 None")
        emit(f"   item_key = {repr(item_key)[:160]}")
        sel = unreal.MetaHumanPipelineSlotSelection(slot_name="Hair", selected_item=item_key)
        ok = coll.default_instance.try_add_slot_selection(sel)
        emit(f"   try_add_slot_selection -> {ok}")

        # -------------------------------------------- #
        step(7, "组装预览（触发本地纹理合成）")
        sub.assemble_for_preview(character=character)
        emit("   assemble_for_preview 完成")

        # -------------------------------------------- #
        step(8, "调整发色（melanin=1 全黑）")
        try:
            ipath = unreal.MetaHumanPaletteItemPath(item_key=item_key)
            params = coll.default_instance.get_instance_parameters(item_path=ipath)
            names = [p.name for p in params]
            emit(f"   发型实例参数 {len(names)} 项：{names[:24]}")
            for p in params:
                if p.name == "Melanin":
                    p.set_float(value=HAIR_MELANIN)
                    emit(f"   Melanin -> {HAIR_MELANIN}")
                elif p.name == "Redness":
                    p.set_float(value=HAIR_REDNESS)
                    emit(f"   Redness -> {HAIR_REDNESS}")
        except Exception as e:
            emit("   发色调整失败（不致命）：" + str(e))

        # -------------------------------------------- #
        step(9, "结果记录")
        try:
            h = next(c for c in sub.get_body_constraints(character)
                     if str(c.name) == "Height")
            emit(f"   复核 height: active={h.is_active} target={h.target_measurement}")
        except Exception as e:
            emit("   复核失败：" + str(e))
        try:
            sk = character.get_editor_property("skin_settings")
            emit(f"   肤色（沿用预设）: u={sk.skin.u:.3f} v={sk.skin.v:.3f}")
        except Exception as e:
            emit("   肤色读取失败：" + str(e))

    finally:
        step(10, "退出编辑态并保存")
        try:
            if sub.is_object_added_for_editing(character):
                sub.remove_object_to_edit(character)
        except Exception:
            pass
        ok = lib.save_asset(TARGET_PATH, only_if_is_dirty=False)
        emit(f"   save -> {ok}")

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
