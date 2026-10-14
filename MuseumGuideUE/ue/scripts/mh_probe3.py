"""MetaHuman 深度探针 3 —— 只读。

  1. 真实的 Slot 名称（不再靠猜）
  2. 逐个检查 Preset 资产：能否进入编辑态、面部系数、身体约束、已选外观
  3. 与现有 MH_MuseumGuide 做对比

结果写 /tmp/mh_probe3_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_probe3_out.txt"
_buf = []


def emit(line=""):
    _buf.append(str(line))


def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")


def h(t):
    emit("")
    emit("=" * 66)
    emit("## " + t)
    emit("=" * 66)


SUB = None
REG = None


def summarize_character(path, label):
    emit(f"   ==== {label}  ({path}) ====")
    asset = unreal.load_asset(path)
    if asset is None:
        emit("      资产未找到")
        return

    if not SUB.try_add_object_to_edit(asset):
        emit("      无法进入编辑态")
        return
    try:
        # --- 面部系数 ---
        try:
            c = list(SUB.get_face_model_coefficients(asset))
            nz = [(i, round(float(v), 3)) for i, v in enumerate(c) if abs(float(v)) > 1e-6]
            emit(f"      面部系数：{len(c)} 维，非零 {len(nz)} 个")
            emit(f"        前 12 非零：{nz[:12]}")
        except Exception as e:
            emit("      get_face_model_coefficients 失败：" + str(e))

        # --- 身体约束中的关键项 ---
        try:
            keys = ["Height", "Masculine/Feminine", "Fat", "Muscularity",
                    "Chest", "Waist", "Hip", "Neck Length", "Across Shoulder"]
            for bc in SUB.get_body_constraints(asset):
                nm = str(bc.name)
                if nm in keys:
                    emit(f"      身体[{nm:20s}] active={bc.is_active} target={round(bc.target_measurement, 2)}")
        except Exception as e:
            emit("      get_body_constraints 失败：" + str(e))

        # --- 关键设置 ---
        for attr in ["skin_settings", "eyes_settings", "makeup_settings",
                     "head_model_settings", "face_evaluation_settings"]:
            try:
                v = getattr(asset, attr)
                emit(f"      {attr} = {repr(v)[:220]}")
            except Exception as e:
                emit(f"      {attr} 读取失败：{str(e)[:80]}")

        # --- 已选外观 ---
        try:
            coll = asset.internal_collection
            emit("      collections: " + str(coll.get_name() if coll else None))
            if coll:
                try:
                    emit("      slot_names = " + str(list(coll.get_slot_names())))
                except Exception as e:
                    emit("      get_slot_names 失败：" + str(e))
                inst = coll.default_instance
                if inst:
                    try:
                        sel = inst.get_slot_selection_data()
                        emit(f"      已选槽位 {len(sel)} 个：")
                        for s in sel:
                            emit("         " + repr(s)[:200])
                    except Exception as e:
                        emit("      get_slot_selection_data 失败：" + str(e))
        except Exception as e:
            emit("      collection 读取失败：" + str(e))

    finally:
        try:
            if SUB.is_object_added_for_editing(asset):
                SUB.remove_object_to_edit(asset)
        except Exception:
            pass


def main():
    global SUB, REG

    SUB = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
    REG = unreal.AssetRegistryHelpers.get_asset_registry()
    try:
        REG.scan_paths_synchronous(["/MetaHumanCharacter/Optional"], force_rescan=True)
    except Exception as e:
        emit("scan 失败：" + str(e))

    h("1. 当前工程的 MH_MuseumGuide")
    summarize_character("/Game/Characters/MetaHumans/MH_MuseumGuide", "现有资产")

    h("2. 候选女性 Preset")
    for name in ["Aoi", "Aera", "Sook-ja", "Sunita", "Lani", "Ada", "Grace",
                 "Celeste", "Vivian", "Etta", "Zuri", "Tuya"]:
        summarize_character(
            f"/MetaHumanCharacter/Optional/Presets/{name}.{name}", name
        )

    h("3. 集合的槽位与可选 Item（对现有资产）")
    asset = unreal.load_asset("/Game/Characters/MetaHumans/MH_MuseumGuide")
    if asset and SUB.try_add_object_to_edit(asset):
        try:
            coll = asset.internal_collection
            for sn in coll.get_slot_names():
                try:
                    keys = coll.get_item_keys_for_slot(sn)
                    emit(f"      槽位[{sn}] {len(keys)} 项")
                    for k in keys[:10]:
                        emit("          " + str(k))
                except Exception as e:
                    emit(f"      槽位[{sn}] 查询失败：{str(e)[:100]}")
            try:
                allk = coll.get_all_item_keys()
                emit(f"      全部 Item Key：{len(allk)} 个")
                for k in list(allk)[:20]:
                    emit("          " + str(k))
            except Exception as e:
                emit("      get_all_item_keys 失败：" + str(e))
        finally:
            if SUB.is_object_added_for_editing(asset):
                SUB.remove_object_to_edit(asset)

    emit("")
    emit("## 探针 3 结束")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit("")
        emit("!!! 未捕获异常 !!!")
        emit(traceback.format_exc())
    finally:
        flush()
