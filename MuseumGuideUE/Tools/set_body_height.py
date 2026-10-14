"""Set the MetaHuman body-height constraint to the approved 168 cm."""

import unreal


ASSET_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide"
TARGET_HEIGHT_CM = 168.0

character = unreal.load_asset(ASSET_PATH)
if character is None:
    raise RuntimeError(f"MetaHuman asset not found: {ASSET_PATH}")

subsystem = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
if not subsystem.try_add_object_to_edit(character):
    raise RuntimeError("MetaHuman character is already being edited")

try:
    constraints = subsystem.get_body_constraints(character)
    height = next(
        (item for item in constraints if str(item.name).lower() == "height"),
        None,
    )
    if height is None:
        raise RuntimeError("MetaHuman height constraint is unavailable")

    height.is_active = True
    height.target_measurement = TARGET_HEIGHT_CM
    subsystem.set_body_constraints(character, constraints)
    subsystem.commit_body_state(character)
    unreal.EditorAssetLibrary.save_loaded_asset(character)
    unreal.log(f"META_HUMAN_POC: body height set to {TARGET_HEIGHT_CM} cm")
finally:
    if subsystem.is_object_added_for_editing(character):
        subsystem.remove_object_to_edit(character)
