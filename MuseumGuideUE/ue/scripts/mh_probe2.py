"""MetaHuman 深度探针 2 —— 只读。

回答四个问题：
  1. Presets/*.uasset 是什么类？怎么用？
  2. 角色的 Slot 结构与每个 Slot 允许哪些 Item？
  3. 面部参数化模型（face model coefficients）是什么形状？
  4. eyes / makeup / head_model / skin 等设置结构的完整字段。

结果写 /tmp/mh_probe2_out.txt
"""

import unreal
import traceback

OUT = "/tmp/mh_probe2_out.txt"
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


def struct_fields(cls_name):
    if not hasattr(unreal, cls_name):
        emit(f"   （不存在 unreal.{cls_name}）")
        return
    try:
        cls = getattr(unreal, cls_name)
        for n in sorted(x for x in dir(cls) if not x.startswith("_")):
            emit("      " + n)
    except Exception as e:
        emit("      枚举失败：" + str(e))


CHAR = "/Game/Characters/MetaHumans/MH_MuseumGuide"


def main():
    # ---------------------------------------------------------------- #
    h("1. Preset 资产是什么类")
    reg = unreal.AssetRegistryHelpers.get_asset_registry()
    # 刷新资产注册表（Optional 内容是引擎装完后才落盘的，缓存过期）
    try:
        reg.scan_paths_synchronous(
            ["/MetaHumanCharacter/Optional"], force_rescan=True
        )
        emit("   scan_paths_synchronous(/MetaHumanCharacter/Optional) 已执行")
    except Exception as e:
        emit("   scan_paths_synchronous 失败：" + str(e))

    for preset_name in ["Aoi", "Aera", "Sook-ja", "Bo"]:
        p = f"/MetaHumanCharacter/Optional/Presets/{preset_name}.{preset_name}"
        try:
            a = unreal.load_asset(p)
            emit(f"   {preset_name:10s} -> {a.get_class().get_name() if a else 'None'}")
        except Exception as e:
            emit(f"   {preset_name:10s} -> 加载失败 {e}")

    # ---------------------------------------------------------------- #
    h("1b. 刷新后重新枚举 Wardrobe Item")
    for folder, tag in [
        ("/MetaHumanCharacter/Optional/Grooms/Bindings/Hair", "WI_Hair"),
    ]:
        try:
            items = sorted(
                n for n in unreal.EditorAssetLibrary.list_assets(folder, recursive=False)
                if tag in n
            )
            emit(f"   [{folder}] {len(items)} 个")
            for n in items:
                emit("      " + n)
        except Exception as e:
            emit(f"   [{folder}] 失败：{e}")

    try:
        items = sorted(
            unreal.EditorAssetLibrary.list_assets(
                "/MetaHumanCharacter/Optional/Clothing", recursive=True
            )
        )
        wi = [n for n in items if "/WI_" in n or n.split(".")[-1].startswith("WI_")]
        emit(f"   [/MetaHumanCharacter/Optional/Clothing 递归] 共 {len(items)} 资产，其中 WI_* {len(wi)} 个")
        for n in wi[:30]:
            emit("      " + n)
    except Exception as e:
        emit("   服装枚举失败：" + str(e))

    # ---------------------------------------------------------------- #
    h("2. 设置结构体字段")
    for c in [
        "MetaHumanCharacterSkinSettings",
        "MetaHumanCharacterSkinProperties",
        "MetaHumanCharacterFrecklesProperties",
        "MetaHumanCharacterAccentRegionProperties",
        "MetaHumanCharacterAccentRegions",
        "MetaHumanCharacterEyesSettings",
        "MetaHumanCharacterMakeupSettings",
        "MetaHumanCharacterHeadModelSettings",
        "MetaHumanCharacterFaceEvaluationSettings",
        "MetaHumanCharacterViewportSettings",
        "MetaHumanCharacterBodyTextures",
    ]:
        emit(f"   -- unreal.{c} --")
        struct_fields(c)

    # ---------------------------------------------------------------- #
    h("3. 角色 Slot 与允许的 Item")
    asset = unreal.load_asset(CHAR)
    if asset is None:
        emit("   资产未找到")
    else:
        sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
        added = False
        try:
            added = sub.try_add_object_to_edit(asset)
            emit("   try_add_object_to_edit -> " + str(added))
            if added:
                coll = asset.internal_collection
                inst = coll.default_instance

                # 已知 slot 名（MetaHuman 标准槽位）
                for slot in [
                    "Hair", "Outfits", "Tops", "Bottoms", "Shoes",
                    "Face", "Body", "Eyebrows", "Eyelashes", "FacialHair",
                    "Headwear", "Glasses", "Earrings", "Makeup",
                ]:
                    try:
                        keys = inst.get_allowed_item_keys_for_slot(slot)
                        emit(f"      slot[{slot:12s}] 允许 {len(keys)} 项")
                        for k in keys[:12]:
                            emit("          " + str(k))
                    except Exception as e:
                        emit(f"      slot[{slot:12s}] 查询异常：{str(e)[:120]}")

                emit("   -- 当前已选 --")
                try:
                    sel = inst.get_slot_selection_data()
                    emit("      " + repr(sel)[:600])
                except Exception as e:
                    emit("      get_slot_selection_data 失败：" + str(e))
        except Exception:
            emit(traceback.format_exc())
        finally:
            try:
                if added and sub.is_object_added_for_editing(asset):
                    sub.remove_object_to_edit(asset)
            except Exception:
                pass

    # ---------------------------------------------------------------- #
    h("4. 面部参数化模型系数")
    if asset is not None:
        sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
        added = False
        try:
            added = sub.try_add_object_to_edit(asset)
            if added:
                try:
                    coeffs = sub.get_face_model_coefficients(asset)
                    emit("   类型：" + str(type(coeffs)))
                    try:
                        emit("   长度：" + str(len(coeffs)))
                        emit("   前 20 个：" + str(list(coeffs)[:20]))
                    except Exception:
                        emit("   值：" + repr(coeffs)[:400])
                except Exception as e:
                    emit("   get_face_model_coefficients 失败：" + str(e))

                try:
                    lm = sub.get_face_landmarks(asset)
                    emit(f"   面部 landmark 数：{len(lm)}")
                    emit("   前 3 个：" + str(lm[:3]))
                except Exception as e:
                    emit("   get_face_landmarks 失败：" + str(e))

                try:
                    pts = sub.get_preset_body_key_points(asset)
                    emit(f"   预设身体关键点：{repr(pts)[:300]}")
                except Exception as e:
                    emit("   get_preset_body_key_points 失败：" + str(e))
        except Exception:
            emit(traceback.format_exc())
        finally:
            try:
                if added and sub.is_object_added_for_editing(asset):
                    sub.remove_object_to_edit(asset)
            except Exception:
                pass

    # ---------------------------------------------------------------- #
    h("5. MetaHumanCollection 接口")
    try:
        for n in sorted(x for x in dir(unreal.MetaHumanCollection) if not x.startswith("_")):
            emit("   " + n)
    except Exception as e:
        emit("   失败：" + str(e))

    h("6. ImportErrorCode / 模板类型等枚举")
    for c in ["ImportErrorCode", "MetaHumanCharacterTemplateType",
              "MetaHumanCharacterSkinPreviewMaterial", "MetaHumanRigType"]:
        emit(f"   -- unreal.{c} --")
        try:
            for n in sorted(x for x in dir(getattr(unreal, c)) if not x.startswith("_")):
                emit("      " + n)
        except Exception as e:
            emit("      失败：" + str(e))

    emit("")
    emit("## 探针 2 结束")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit("")
        emit("!!! 未捕获异常 !!!")
        emit(traceback.format_exc())
    finally:
        flush()
