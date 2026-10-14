"""Request Epic high-resolution textures and expressive face rig for the POC.

Requires an authenticated Epic account and network access in Unreal Editor.
The source reference sheets are not passed to this script.
"""

import unreal


character = unreal.load_asset("/Game/Characters/MetaHumans/MH_MuseumGuide")
if character is None:
    raise RuntimeError("MetaHuman prototype asset is missing")

subsystem = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
if not subsystem.try_add_object_to_edit(character):
    raise RuntimeError("MetaHuman character is already being edited")

try:
    rig = unreal.MetaHumanCharacterAutoRiggingRequestParams()
    rig.blocking = True
    rig.report_progress = True
    rig.rig_type = unreal.MetaHumanRigType.JOINTS_AND_BLEND_SHAPES
    rig_result = subsystem.request_auto_rigging(character, rig)
    unreal.log(f"META_HUMAN_POC: expressive rig request returned {rig_result}")

    textures = unreal.MetaHumanCharacterTextureRequestParams()
    textures.blocking = True
    textures.report_progress = True
    texture_result = subsystem.request_texture_sources(character, textures)
    unreal.log(f"META_HUMAN_POC: texture request returned {texture_result}")

    unreal.EditorAssetLibrary.save_loaded_asset(character)
finally:
    if subsystem.is_object_added_for_editing(character):
        subsystem.remove_object_to_edit(character)
