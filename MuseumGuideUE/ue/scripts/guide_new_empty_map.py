# -*- coding: utf-8 -*-
"""建一张全新空白地图 M_Empty，用于对照实验（穹顶是否为 M_GuideDemo 特有）。"""
import unreal

OUT = "/tmp/guide_empty_out.txt"
_lines = []

def emit(s):
    _lines.append(str(s))

try:
    els = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    ok = els.new_level("/Game/Maps/M_Empty")
    emit("new_level: %s" % ok)
    if ok:
        els.save_current_level()
        emit("已保存 /Game/Maps/M_Empty")
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
print("DONE")
