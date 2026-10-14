"""MetaHuman 能力探针 —— 只读，不修改任何资产。

结论直接写入文件（不依赖引擎日志通道：UE 命令行下 Python 的
print/unreal.log 在 -stdout 模式里都取不到，写文件最可靠）。

运行：
    UnrealEditor-Cmd <uproject> -run=pythonscript \
        -script="<此文件>" -unattended -nosplash -nopause -stdout
"""

import unreal
import sys
import traceback

OUT = "/tmp/mh_probe_out.txt"
_buf = []


def emit(line=""):
    _buf.append(str(line))


def flush():
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(_buf) + "\n")


def h(title):
    emit("")
    emit("=" * 66)
    emit("## " + title)
    emit("=" * 66)


def dump_type(name, label=None):
    h(label or name)
    if not hasattr(unreal, name):
        emit("   不存在：unreal." + name)
        return
    try:
        cls = getattr(unreal, name)
        for n in sorted(x for x in dir(cls) if not x.startswith("_")):
            emit("   " + n)
    except Exception as e:
        emit("   失败：" + str(e))


def main():
    h("0. 引擎与 Python")
    try:
        emit("   引擎版本：" + str(unreal.SystemLibrary.get_engine_version()))
    except Exception as e:
        emit("   引擎版本读取失败：" + str(e))
    emit("   Python：" + sys.version.replace("\n", " "))

    # ---------------------------------------------------------------- #
    h("1. MetaHuman 相关 Python 类型")
    for c in [
        "MetaHumanCharacter",
        "MetaHumanCharacterEditorSubsystem",
        "MetaHumanCharacterFactoryNew",
        "MetaHumanCollection",
        "MetaHumanPipelineSlotSelection",
        "MetaHumanPaletteItemPath",
        "MetaHumanCharacterTemplateType",
        "MetaHumanInstanceParameters",
        "MetaHumanPaletteItem",
    ]:
        emit(f"   {'OK' if hasattr(unreal, c) else 'NO'}  unreal.{c}")

    dump_type("MetaHumanCharacterEditorSubsystem")
    dump_type("MetaHumanCharacter")
    dump_type("MetaHumanInstanceParameters")

    # ---------------------------------------------------------------- #
    h("5. 现有资产 MH_MuseumGuide")
    asset = unreal.load_asset("/Game/Characters/MetaHumans/MH_MuseumGuide")
    if asset is None:
        emit("   未找到 /Game/Characters/MetaHumans/MH_MuseumGuide")
    else:
        emit("   类：" + asset.get_class().get_name())
        emit("   路径：" + asset.get_path_name())
        emit("   -- 非方法属性 --")
        for p in sorted(x for x in dir(asset) if not x.startswith("_")):
            try:
                v = getattr(asset, p)
            except Exception:
                continue
            if callable(v):
                continue
            emit(f"      {p} = {v!r}"[:200])

    # ---------------------------------------------------------------- #
    h("6. 本地发型 Wardrobe Item")
    try:
        items = sorted(
            n
            for n in unreal.EditorAssetLibrary.list_assets(
                "/MetaHumanCharacter/Optional/Grooms/Bindings/Hair", recursive=False
            )
            if "WI_Hair" in n
        )
        for n in items:
            emit("   " + n)
        emit(f"   —— 共 {len(items)} 个")
    except Exception as e:
        emit("   枚举失败：" + str(e))

    # ---------------------------------------------------------------- #
    h("7. 本地服装 Wardrobe Item")
    for folder in [
        "/MetaHumanCharacter/Optional/Clothing",
        "/MetaHumanCharacter/Optional/Clothing/Common",
        "/MetaHumanCharacter/Optional/Clothing/DefaultGarment",
    ]:
        try:
            items = sorted(unreal.EditorAssetLibrary.list_assets(folder, recursive=False))
            emit(f"   [{folder}] {len(items)} 项")
            for n in items[:15]:
                emit("      " + n)
        except Exception as e:
            emit(f"   [{folder}] 失败：{e}")

    # ---------------------------------------------------------------- #
    h("8. 身体约束（可参数化项）")
    if asset is not None:
        sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
        try:
            if not sub.try_add_object_to_edit(asset):
                emit("   无法置为编辑态")
            else:
                try:
                    for c in sub.get_body_constraints(asset):
                        emit(f"      {str(c.name):32s} active={c.is_active} target={c.target_measurement}")
                except Exception as e:
                    emit("   get_body_constraints 失败：" + str(e))
        finally:
            try:
                if sub.is_object_added_for_editing(asset):
                    sub.remove_object_to_edit(asset)
            except Exception:
                pass

    # ---------------------------------------------------------------- #
    h("9. 角色实例槽位（当前已选外观）")
    if asset is not None:
        try:
            coll = asset.internal_collection
            emit("   internal_collection = " + repr(coll))
            if coll is not None:
                inst = coll.default_instance
                emit("   default_instance = " + repr(inst))
                if inst is not None:
                    for n in sorted(x for x in dir(inst) if not x.startswith("_")):
                        emit("      ." + n)
        except Exception as e:
            emit("   失败：" + str(e))

    emit("")
    emit("=" * 66)
    emit("## 探针结束")
    emit("=" * 66)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit("")
        emit("!!! 未捕获异常 !!!")
        emit(traceback.format_exc())
    finally:
        flush()
