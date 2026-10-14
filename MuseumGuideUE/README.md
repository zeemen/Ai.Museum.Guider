# Museum Guide MetaHuman POC (UE 5.8)

This is a separate Unreal Engine 5.8 proof-of-concept project. It does not replace or modify the Blender source files in the parent folder.

## Verified local setup

- Unreal Engine 5.8.2, MetaHuman Creator, MetaHuman Animator, MetaHuman Live Link, and MetaHuman Creator Core Data are installed locally.
- `Content/Characters/MetaHumans/MH_MuseumGuide.uasset` is a saved editable MetaHuman Character asset, created with the official UE 5.8 Python API.
- `Tools/create_metahuman_asset.py` is idempotent and can recreate the starting character asset if needed.
- `Tools/set_body_height.py` applied the approved 168 cm body-height constraint (confirmed by a successful UE commandlet run).
- `Tools/add_bob_hair.py` selects and saves the bundled straight-bob groom for the character. Its color and final appearance still need editor review.

## Current status

The character is an **editable MetaHuman starting asset**, not a finished likeness, assembled rig, or AI-driven host. The supplied front/side design images have not been uploaded to Epic or applied to the character. Cloud processing was attempted with user approval, but UE's unattended session reported `EOS_InvalidAuth` and then waited for Epic device-code authorization; no successful texture download or auto-rig is verified. The pending commandlet was stopped. No animation, custom outfit, or interaction backend has been added yet. The 168 cm height constraint is verified. A bundled bob groom is saved in the asset, but its color and appearance still need visual verification.

## Next production steps

1. Open `MuseumGuideUE.uproject`, then open `/Game/Characters/MetaHumans/MH_MuseumGuide` in the Content Browser.
2. Sculpt the face against the supplied turnaround and head close-ups. Do not treat the previous low-detail Blender GLB as accurate facial geometry.
3. Verify the bundled bob groom and set it to natural black. Build or source a licensed powder-blue waistcoat, white high-neck blouse, charcoal trousers, loafers, badge, and headset.
4. Sign in to MetaHuman Creator from an interactive editor session, then run `Tools/request_high_fidelity.py` or request high-resolution textures and blendshape face rig in the UI; assemble a high-fidelity preview. Cloud processing was explicitly approved, but sign-in remains necessary.
5. Validate neutral, smile, blink, greeting, explanation, listening, and speech lip-sync in the target runtime before connecting ASR, dialogue/LLM, and TTS.

Epic reference: https://dev.epicgames.com/documentation/metahuman/metahuman-creator-python-scripting-in-unreal-engine
