# -*- coding: utf-8 -*-
# Mixamo → MetaHuman 动捕管线（一次跑通：导入 → 源 IK Rig → 克隆 Retargeter → 批量重定向）
# 用法（需完整编辑器，可 NullRHI）：
#   UnrealEditor-Cmd <uproject> -run=pythonscript -script=<本文件> -unattended -nullrhi -nosplash -nopause -stdout
# 前置：mocap_in/*.fbx（Mixamo 下载；第一个文件带皮肤，其余 Without Skin）
import unreal, os, glob

IN_DIR   = "/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman/mocap_in"
SRC_PATH = "/Game/Animations/MocapSource"      # Mixamo 原始导入
OUT_PATH = "/Game/Animations/Mocap"            # 重定向产物（AS_MH_<手势名>）
RTG_SRC  = "/MetaHumanCharacter/Animation/Retargeting/RTG_MH_IKRig"
RTG_DST  = OUT_PATH + "/RTG_MixamoToMH"
RIG_DST  = OUT_PATH + "/IK_MixamoRig"
TARGET_MESH = "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/Body/SKM_MH_MuseumGuide_BodyMesh"

def log(m): unreal.log_warning("[Mocap] %s" % m)

# MH 链名 → Mixamo 骨骼（start, end）。metacarpal 8 条链 Mixamo 无对应骨，跳过。
CHAIN_MAP = {
    "Root":           ("Hips", "Hips"),
    "Spine":          ("Spine1", "Spine2"),
    "Neck":           ("Neck", "Head"),
    "Head":           ("Head", "HeadTop_End"),
    "LeftClavicle":   ("LeftShoulder", "LeftArm"),
    "RightClavicle":  ("RightShoulder", "RightArm"),
    "LeftArm":        ("LeftArm", "LeftHand"),
    "RightArm":       ("RightArm", "RightHand"),
    "LeftLeg":        ("LeftUpLeg", "LeftFoot"),
    "RightLeg":       ("RightUpLeg", "RightFoot"),
    "LeftIndex":      ("LeftHandIndex1", "LeftHandIndex3"),
    "LeftMiddle":     ("LeftHandMiddle1", "LeftHandMiddle3"),
    "LeftRing":       ("LeftHandRing1", "LeftHandRing3"),
    "LeftPinky":      ("LeftHandPinky1", "LeftHandPinky3"),
    "LeftThumb":      ("LeftHandThumb1", "LeftHandThumb3"),
    "RightIndex":     ("RightHandIndex1", "RightHandIndex3"),
    "RightMiddle":    ("RightHandMiddle1", "RightHandMiddle3"),
    "RightRing":      ("RightHandRing1", "RightHandRing3"),
    "RightPinky":     ("RightHandPinky1", "RightHandPinky3"),
    "RightThumb":     ("RightHandThumb1", "RightHandThumb3"),
}

def import_all():
    fbxs = sorted(glob.glob(os.path.join(IN_DIR, "*.fbx")))
    if not fbxs:
        log("mocap_in 无 FBX，跳过导入")
        return None, []
    at = unreal.AssetToolsHelpers.get_asset_tools()
    skel = None
    anims = []
    mesh = None
    for f in fbxs:
        name = os.path.splitext(os.path.basename(f))[0]
        ui = unreal.FbxImportUI()
        ui.set_editor_property("mesh_type_to_import", unreal.FBXImportType.ANIMATION)
        ui.set_editor_property("import_mesh", False)
        ui.set_editor_property("import_animations", True)
        ui.set_editor_property("import_materials", False)
        ui.set_editor_property("import_textures", False)
        if skel:
            ui.set_editor_property("skeleton", skel)
        task = unreal.AssetImportTask()
        task.set_editor_property("filename", f)
        task.set_editor_property("destination_path", SRC_PATH)
        task.set_editor_property("automated", True)
        task.set_editor_property("save", True)
        task.set_editor_property("options", ui)
        at.import_asset_tasks([task])
        # 找产物：动画序列 /（首个带皮肤文件）骨骼网格 / 骨架
        for a in unreal.EditorAssetLibrary.list_assets(SRC_PATH, recursive=True):
            an = os.path.splitext(os.path.basename(a))[0]
            obj = unreal.load_object(None, a)
            if isinstance(obj, unreal.AnimSequence) and an == name:
                anims.append(obj)
            elif isinstance(obj, unreal.SkeletalMesh) and mesh is None:
                mesh = obj
            elif isinstance(obj, unreal.Skeleton) and skel is None:
                skel = obj
        log("已导入 %s（累计动画 %d 个）" % (name, len(anims)))
    if skel: log("源骨架 = %s" % skel.get_path_name())
    if mesh: log("源网格 = %s" % mesh.get_path_name())
    else:    log("警告：无源网格（首个 FBX 需带皮肤），批量重定向将失败")
    return mesh, anims

def find_bone_candidates(suffix):
    s = suffix.lower()
    return ["mixamorig:%s" % suffix, "mixamorig_%s" % suffix, suffix, "mixamorig:" + s]

def build_source_rig(mesh, skel):
    if not mesh:
        log("无源网格，跳过源 Rig")
        return None
    if unreal.EditorAssetLibrary.does_asset_exist(RIG_DST):
        rig = unreal.load_object(None, RIG_DST + ".IK_MixamoRig")
        log("源 Rig 已存在，复用")
    else:
        at = unreal.AssetToolsHelpers.get_asset_tools()
        rig = at.create_asset("IK_MixamoRig", OUT_PATH, unreal.IKRigDefinition, None)
    ctrl = unreal.IKRigController.get_controller(rig)
    ctrl.set_skeletal_mesh(mesh)
    try:
        ctrl.set_retarget_root("mixamorig:Hips")
    except Exception as e:
        log("set_retarget_root 失败：%s" % e)
    existing = {c.chain_name for c in ctrl.get_retarget_chains()}
    for chain_name, (sfx_s, sfx_e) in CHAIN_MAP.items():
        if chain_name in existing:
            continue
        ok = False
        for s in find_bone_candidates(sfx_s):
            for e in find_bone_candidates(sfx_e):
                try:
                    ctrl.add_retarget_chain(chain_name, s, e, "")
                    ok = True
                    break
                except Exception:
                    pass
            if ok: break
        log("链 %s：%s" % (chain_name, "OK" if ok else "失败（骨骼名未命中）"))
    # 回读解析结果做校验
    for c in ctrl.get_retarget_chains():
        try:
            sb = c.get_editor_property("start_bone").get_editor_property("bone_name")
            eb = c.get_editor_property("end_bone").get_editor_property("bone_name")
            log("  校验 %s: %s -> %s" % (c.chain_name, sb, eb))
        except Exception:
            pass
    unreal.EditorAssetLibrary.save_asset(rig.get_path_name())
    return rig

def build_retargeter(mixamo_rig):
    if unreal.EditorAssetLibrary.does_asset_exist(RTG_DST):
        rtg = unreal.load_object(None, RTG_DST + ".RTG_MixamoToMH")
        log("Retargeter 已存在，复用")
    else:
        rtg = unreal.EditorAssetLibrary.duplicate_asset(RTG_SRC, RTG_DST)
        log("已克隆 RTG_MH_IKRig → %s" % RTG_DST)
    rctrl = unreal.IKRetargeterController.get_controller(rtg)
    rctrl.set_ik_rig(unreal.RetargetSourceOrTarget.SOURCE, mixamo_rig)
    src = rctrl.get_ik_rig(unreal.RetargetSourceOrTarget.SOURCE)
    dst = rctrl.get_ik_rig(unreal.RetargetSourceOrTarget.TARGET)
    log("Retargeter source=%s target=%s" % (src.get_path_name() if src else None,
                                            dst.get_path_name() if dst else None))
    unreal.EditorAssetLibrary.save_asset(rtg.get_path_name())
    return rtg

def retarget_all(anims, mesh, rtg):
    if not anims or not mesh or not rtg:
        log("重定向前置缺失（anims=%d mesh=%s rtg=%s）" % (len(anims), mesh, rtg))
        return
    tm = unreal.load_object(None, TARGET_MESH + "." + "SKM_MH_MuseumGuide_BodyMesh")
    if not tm:
        log("目标网格加载失败：%s" % TARGET_MESH)
        return
    assets = [unreal.AssetData(a) for a in anims]
    inputs = unreal.FIKRetargetBatchOperationInputs()
    inputs.set_editor_property("assets_to_retarget", assets)
    inputs.set_editor_property("source_mesh", mesh)
    inputs.set_editor_property("target_mesh", tm)
    inputs.set_editor_property("ik_retarget_asset", rtg)
    inputs.set_editor_property("target_path", OUT_PATH)
    inputs.set_editor_property("prefix", "AS_MH_")
    inputs.set_editor_property("b_overwrite_existing_files", True)
    results = unreal.IKRetargetBatchOperation.run_batch_retarget(inputs)
    log("批量重定向完成，产出 %d 个：" % len(results))
    for r in results:
        log("  %s" % r.package_name)

mesh, anims = import_all()
if mesh and anims:
    skel = anims[0].get_editor_property("skeleton")
    rig = build_source_rig(mesh, skel)
    if rig:
        rtg = build_retargeter(rig)
        retarget_all(anims, mesh, rtg)
else:
    log("导入不完整，仅执行已可执行步骤")
