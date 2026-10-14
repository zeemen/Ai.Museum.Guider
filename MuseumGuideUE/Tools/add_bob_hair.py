"""Add the bundled shoulder-length straight bob to the MetaHuman prototype."""

import unreal


CHARACTER_PATH = "/Game/Characters/MetaHumans/MH_MuseumGuide"
HAIR_PATH = (
    "/MetaHumanCharacter/Optional/Grooms/Bindings/Hair/"
    "WI_Hair_M_BobStraight.WI_Hair_M_BobStraight"
)

character = unreal.load_asset(CHARACTER_PATH)
hair = unreal.load_asset(HAIR_PATH)
if character is None or hair is None:
    raise RuntimeError("Required MetaHuman character or bundled bob hair is missing")

item_key = character.internal_collection.try_add_item_from_wardrobe_item("Hair", hair)
selection = unreal.MetaHumanPipelineSlotSelection(
    slot_name="Hair", selected_item=item_key
)
character.internal_collection.default_instance.try_add_slot_selection(selection)

unreal.EditorAssetLibrary.save_asset(CHARACTER_PATH, only_if_is_dirty=False)
unreal.log("META_HUMAN_POC: straight bob hair selected; color needs editor review")
