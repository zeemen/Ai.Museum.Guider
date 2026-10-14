# -*- coding: utf-8 -*-
"""枚举导览员蓝图实例的全部组件，定位画面里的巨大球体。"""
import unreal

OUT = "/tmp/guide_components_out.txt"
MAP = "/Game/Maps/M_GuideDemo"

_lines = []
def emit(s):
    _lines.append(str(s))

try:
    unreal.EditorLoadingAndSavingUtils.load_map(MAP)
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    for a in eas.get_all_level_actors():
        label = a.get_actor_label()
        if not label.startswith("BP_MH_MuseumGuide"):
            continue
        emit("== Actor: %s (%s) loc=%s scale=%s" % (
            label, a.get_class().get_name(),
            a.get_actor_location(), a.get_actor_scale3d()))
        comps = a.get_components_by_class(unreal.ActorComponent)
        for c in comps:
            cls = c.get_class().get_name()
            name = c.get_name()
            own = c.get_owner().get_actor_label() if c.get_owner() else "?"
            vis = ""
            try:
                sc = unreal.CastToSceneComponent(c) if False else None
            except Exception:
                pass
            extra = ""
            if hasattr(c, "get_editor_property"):
                for k in ("relative_scale3d", "relative_location"):
                    try:
                        v = c.get_editor_property(k)
                        extra += " %s=%s" % (k, v)
                    except Exception:
                        pass
                try:
                    vv = c.get_editor_property("visible")
                    extra += " visible=%s" % vv
                except Exception:
                    pass
                for k in ("skeletal_mesh", "skeletal_mesh_asset", "groom_asset",
                          "binding_asset", "front_hair_groom"):
                    try:
                        v = c.get_editor_property(k)
                        if v:
                            extra += " %s=%s" % (k, v.get_path_name())
                    except Exception:
                        pass
            emit("  [%s] %s (owner=%s)%s" % (cls, name, own, extra))
except Exception:
    import traceback
    emit(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(_lines))
