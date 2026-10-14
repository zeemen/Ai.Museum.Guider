"""Create a local editable MetaHuman Character asset in UE 5.8.

Run from UnrealEditor-Cmd with the PythonScriptPlugin enabled. This does not
request cloud rigging or texture downloads and does not create a likeness.
"""

import unreal


PACKAGE = "/Game/Characters/MetaHumans"
NAME = "MH_MuseumGuide"
ASSET_PATH = f"{PACKAGE}/{NAME}"


def main():
    if unreal.EditorAssetLibrary.does_asset_exist(ASSET_PATH):
        unreal.log(f"META_HUMAN_POC: asset already exists: {ASSET_PATH}")
        return

    asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
    character = asset_tools.create_asset(
        asset_name=NAME,
        package_path=PACKAGE,
        asset_class=unreal.MetaHumanCharacter,
        factory=unreal.new_object(type=unreal.MetaHumanCharacterFactoryNew),
    )
    if not character:
        raise RuntimeError("MetaHuman Character asset creation failed")
    if not unreal.EditorAssetLibrary.save_loaded_asset(character):
        raise RuntimeError("MetaHuman Character asset could not be saved")
    unreal.log(f"META_HUMAN_POC: created and saved {ASSET_PATH}")


main()
