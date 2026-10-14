# -*- coding: utf-8 -*-
# 探针：确认 MH 侧重定向链路两端配置（只读，不改资产）
import unreal

def log(msg):
    unreal.log_warning("[MocapProbe] %s" % msg)

# 1) 成品身体网格用哪个骨架
body_mesh = unreal.load_object(None, "/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/Body/SKM_MH_MuseumGuide_BodyMesh.SKM_MH_MuseumGuide_BodyMesh")
if body_mesh:
    skel = body_mesh.get_editor_property("skeleton")
    log("BodyMesh=%s Skeleton=%s" % (body_mesh.get_name(), skel.get_path_name() if skel else None))
else:
    log("BodyMesh 加载失败")

# 2) 引擎自带 MH IK Rig 的链配置
rig = unreal.load_object(None, "/MetaHumanCharacter/Animation/Retargeting/IK_MH_IKRig.IK_MH_IKRig")
if rig:
    log("IK_MH_IKRig skeleton=%s" % rig.get_editor_property("preview_skeletal_mesh"))
    try:
        ctrl = unreal.IKRigController.get_controller(rig)
        chains = ctrl.get_retarget_chains()
        log("链数量=%d" % len(chains))
        if chains:
            log("BoneChain 属性: %s" % [a for a in dir(chains[0]) if not a.startswith("_")])
        for c in chains:
            try:
                log("  chain %s: %s -> %s" % (c.chain_name, c.start_bone, c.end_bone))
            except Exception:
                log("  chain raw: %r" % c)
    except Exception as e:
        log("IKRigController 失败: %s" % e)
    body = unreal.load_object(None, "/MetaHumanCharacter/Body/IdentityTemplate/SKM_Body.SKM_Body")
    if body:
        log("SKM_Body skeleton=%s" % body.get_editor_property("skeleton").get_path_name())
else:
    log("IK_MH_IKRig 加载失败")

# 3) RTG 的源/目标 rig
rtg = unreal.load_object(None, "/MetaHumanCharacter/Animation/Retargeting/RTG_MH_IKRig.RTG_MH_IKRig")
if rtg:
    try:
        rctrl = unreal.IKRetargeterController.get_controller(rtg)
        src = rctrl.get_ik_rig(unreal.RetargetSourceOrTarget.SOURCE)
        dst = rctrl.get_ik_rig(unreal.RetargetSourceOrTarget.TARGET)
        log("RTG source=%s target=%s" % (src.get_path_name() if src else None, dst.get_path_name() if dst else None))
    except Exception as e:
        log("RetargeterController 失败: %s" % e)
else:
    log("RTG_MH_IKRig 加载失败")
