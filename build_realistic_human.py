"""Build an editable MPFB museum host and a realtime-oriented GLB.

Run with Blender 5.2+: blender -b -noaudio --python build_realistic_human.py
The official MPFB extension and CC0 system/face asset packs must be installed.
"""

import bpy
import math
from pathlib import Path
from mathutils import Vector


OUT = Path(__file__).resolve().parent
ASSETS = Path.home() / "Library/Application Support/Blender/5.2/extensions/.user/user_default/mpfb/data"
PREFIX = "museum_host_realistic"


def mat(name, color, roughness=0.65, metallic=0.0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    m.node_tree.nodes.clear()
    bsdf = m.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    output = m.node_tree.nodes.new("ShaderNodeOutputMaterial")
    m.node_tree.links.new(bsdf.outputs["BSDF"], output.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return m


def load_mesh(relpath, kind):
    base = bpy.data.objects.get("Museum host | skin and face")
    if base is not None:
        bpy.ops.object.select_all(action="DESELECT")
        base.select_set(True)
        bpy.context.view_layer.objects.active = base
    before = set(bpy.data.objects)
    result = bpy.ops.mpfb.load_library_clothes(filepath=str(ASSETS / relpath), object_type=kind)
    assert result == {"FINISHED"}, (relpath, result)
    objects = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    assert objects, relpath
    return objects[0]


def bounds(obj):
    return [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]


def split_garment(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="LOOSE")
    bpy.ops.object.mode_set(mode="OBJECT")
    return list(bpy.context.selected_objects)


def recolor(obj, material):
    obj.data.materials.clear()
    obj.data.materials.append(material)


def add_uv_sphere(name, loc, scale, material, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, location=loc)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(material)
    if parent:
        obj.parent = parent
    return obj


def make_vest(rig, cloth):
    # Tailored, open-front panel shell. Kept separate for later pattern/fit sculpting.
    verts, faces = [], []
    steps, rings = 40, 7
    for ring in range(rings):
        frac = ring / (rings - 1)
        gap = .012 + .118 * frac ** 3
        angles = [(-math.pi / 2 + gap) + (2 * math.pi - 2 * gap) * i / steps for i in range(steps + 1)]
        for ang in angles:
            side = abs(math.cos(ang))
            front = max(0, -math.sin(ang))
            top = 1.21 - .13 * (front ** 4) * (1 - side) - .045 * (side ** 10)
            z = .79 + frac * (top - .79)
            # Waist suppression and a more relaxed hip hem.
            waist = .132 + .018 * abs((z - 1.00) / .25)
            chest = .012 * max(0, min(1, (z - 1.00) / .18))
            x = (waist + chest + .025) * math.cos(ang)
            bust = .055 * math.exp(-((z - 1.13) / .085) ** 2)
            y = (.143 + bust) * math.sin(ang) - .006
            verts.append((x, y, z))
    for j in range(rings - 1):
        for i in range(steps):
            a = j * (steps + 1) + i
            faces.append((a, a + 1, a + steps + 2, a + steps + 1))
    mesh = bpy.data.meshes.new("Tailored waistcoat mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    vest = bpy.data.objects.new("Powder blue tailored waistcoat", mesh)
    bpy.context.collection.objects.link(vest)
    vest.parent = rig
    vest.data.materials.append(cloth)
    for poly in mesh.polygons:
        poly.use_smooth = True
    solid = vest.modifiers.new("Fabric thickness", "SOLIDIFY")
    solid.thickness = .0035
    bevel = vest.modifiers.new("Soft seam edges", "BEVEL")
    bevel.width = .002
    bevel.segments = 2
    lower = vest.vertex_groups.new(name="spine05")
    upper = vest.vertex_groups.new(name="spine01")
    for vertex in mesh.vertices:
        blend = min(1.0, max(0.0, (vertex.co.z - .82) / .36))
        lower.add([vertex.index], max(.001, 1-blend), "REPLACE")
        upper.add([vertex.index], max(.001, blend), "REPLACE")
    armature = vest.modifiers.new("Follow torso rig", "ARMATURE")
    armature.object = rig
    return vest


def shorten_front_bangs(hair):
    # The stock bob hangs over one eye; lift its front tips toward the brow to
    # match the supplied side-part reference while retaining the bob silhouette.
    for vertex in hair.data.vertices:
        x, y, z = vertex.co
        if x < .025 and y < -.075 and z < 1.42:
            influence = min(1.0, max(0.0, (-y - .075) / .035))
            vertex.co.z += (1.42 - z) * .95 * influence
    hair.data.update()


def make_cylinder_between(name, p1, p2, radius, material, parent):
    mid = (Vector(p1) + Vector(p2)) / 2
    direction = Vector(p2) - Vector(p1)
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=radius, depth=direction.length, location=mid)
    o = bpy.context.object
    o.name = name
    o.rotation_euler = direction.to_track_quat("Z", "Y").to_euler()
    o.data.materials.append(material)
    o.parent = parent
    return o


def bind_accessory(obj, rig, bone):
    group = obj.vertex_groups.new(name=bone)
    group.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
    modifier = obj.modifiers.new("Follow " + bone, "ARMATURE")
    modifier.object = rig


def make_inner_placket(rig, material):
    mesh = bpy.data.meshes.new("High-neck inner blouse panel mesh")
    mesh.from_pydata([
        (-.049, -.139, 1.02), (.049, -.139, 1.02),
        (.043, -.117, 1.255), (-.043, -.117, 1.255),
    ], [], [(0, 1, 2, 3)])
    mesh.update()
    obj = bpy.data.objects.new("White high-neck blouse inset", mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = rig
    mesh.materials.append(material)
    bind_accessory(obj, rig, "spine01")
    solid = obj.modifiers.new("Cotton thickness", "SOLIDIFY")
    solid.thickness = .002
    return obj


def set_bone_pose(rig, angles):
    for pb in rig.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = (0, 0, 0)
    for name, values in angles.items():
        rig.pose.bones[name].rotation_euler = [math.radians(v) for v in values]


def create_action(rig, name, middle_pose, duration=48):
    action = bpy.data.actions.new(name)
    rig.animation_data_create()
    rig.animation_data.action = action
    bones = set(middle_pose) | {"head", "neck01", "upperarm01.L", "upperarm01.R", "lowerarm01.L", "lowerarm01.R", "wrist.L", "wrist.R"}
    for frame, angles in [(1, {}), (duration // 2, middle_pose), (duration, {})]:
        set_bone_pose(rig, angles)
        for name in bones:
            rig.pose.bones[name].keyframe_insert(data_path="rotation_euler", frame=frame, group=name)
    rig.animation_data.action = None
    set_bone_pose(rig, {})
    return action


def make_runtime_face_mesh(source, rig):
    """Remove clothed skin from the GLB without losing facial morph targets."""
    source_group = source.vertex_groups["Visible skin: head and hands"]
    keep = set()
    for vertex in source.data.vertices:
        if any(group.group == source_group.index and group.weight > .5 for group in vertex.groups):
            keep.add(vertex.index)
    old_to_new = {old: new for new, old in enumerate(sorted(keep))}
    old_polys = [poly for poly in source.data.polygons if all(index in keep for index in poly.vertices)]
    mesh = bpy.data.meshes.new("Visible face and hands mesh")
    mesh.from_pydata(
        [source.data.vertices[index].co[:] for index in sorted(keep)],
        [],
        [tuple(old_to_new[index] for index in poly.vertices) for poly in old_polys],
    )
    mesh.update()
    for material in source.data.materials:
        mesh.materials.append(material)
    for new_poly, old_poly in zip(mesh.polygons, old_polys):
        new_poly.material_index = old_poly.material_index
        new_poly.use_smooth = old_poly.use_smooth
    for old_uv in source.data.uv_layers:
        new_uv = mesh.uv_layers.new(name=old_uv.name)
        for new_poly, old_poly in zip(mesh.polygons, old_polys):
            for new_loop, old_loop in zip(new_poly.loop_indices, old_poly.loop_indices):
                new_uv.data[new_loop].uv = old_uv.data[old_loop].uv
    obj = bpy.data.objects.new("Runtime face and hands | covered skin removed", mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = rig
    obj.matrix_parent_inverse = source.matrix_parent_inverse.copy()
    obj.matrix_basis = source.matrix_basis.copy()
    for old_group in source.vertex_groups:
        obj.vertex_groups.new(name=old_group.name)
    for old_index, new_index in old_to_new.items():
        for group in source.data.vertices[old_index].groups:
            obj.vertex_groups[group.group].add([new_index], group.weight, "REPLACE")
    if source.data.shape_keys:
        for old_key in source.data.shape_keys.key_blocks:
            new_key = obj.shape_key_add(name=old_key.name, from_mix=False)
            new_key.slider_min = old_key.slider_min
            new_key.slider_max = old_key.slider_max
            new_key.value = old_key.value
            for old_index, new_index in old_to_new.items():
                new_key.data[new_index].co = old_key.data[old_index].co
    modifier = obj.modifiers.new("Humanoid skinning", "ARMATURE")
    modifier.object = rig
    return obj


def main():
    bpy.ops.preferences.addon_enable(module="bl_ext.user_default.mpfb")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.MPFB_NH_phenotype_gender = "female"
    scene.MPFB_NH_phenotype_race = "asian"
    scene.MPFB_NH_phenotype_age = "young"
    scene.MPFB_NH_phenotype_influence = 1.0
    assert bpy.ops.mpfb.create_human() == {"FINISHED"}
    human = bpy.context.active_object
    human.name = "Museum host | skin and face"
    assert bpy.ops.mpfb.add_standard_rig() == {"FINISHED"}
    rig = human.parent
    rig.name = "Museum host | standard humanoid rig"

    scene.MPFB_ASLS_skin_type = "ENHANCED_SSS"
    bpy.ops.mpfb.load_library_skin(filepath=str(ASSETS / "skins/young_asian_female/young_asian_female.mhmat"))
    hair = None
    for rel, kind, name in [
        ("eyes/high-poly/high-poly.mhclo", "Eyes", "Eyes | high-poly"),
        ("eyebrows/eyebrow003/eyebrow003.mhclo", "Eyebrows", "Natural eyebrows"),
        ("eyelashes/eyelashes01/eyelashes01.mhclo", "Eyelashes", "Eyelashes"),
        ("teeth/teeth_base/teeth_base.mhclo", "Teeth", "Teeth"),
        ("tongue/tongue01/tongue01.mhclo", "Tongue", "Tongue"),
        ("hair/bob01/bob01.mhclo", "Hair", "Short side-part bob"),
    ]:
        path = ASSETS / rel
        if path.exists():
            loaded = load_mesh(rel, kind)
            loaded.name = name
            if kind == "Hair":
                hair = loaded

    scene.MPFB_FAOP_faceunits01 = True
    scene.MPFB_FAOP_visemes02 = True
    scene.MPFB_FAOP_visemes01 = False
    bpy.ops.object.select_all(action="DESELECT")
    human.select_set(True)
    bpy.context.view_layer.objects.active = human
    face_result = bpy.ops.mpfb.load_face_shape_keys()
    print("FACE_SHAPES", face_result, len(human.data.shape_keys.key_blocks) if human.data.shape_keys else 0)
    for key_name in ("mouthSmileLeft", "mouthSmileRight"):
        human.data.shape_keys.key_blocks[key_name].value = .22
    for key_name in ("cheekSquintLeft", "cheekSquintRight"):
        human.data.shape_keys.key_blocks[key_name].value = .08

    elegant = load_mesh("clothes/female_elegantsuit01/female_elegantsuit01.mhclo", "Clothes")
    blouse = None
    for part in split_garment(elegant):
        if max(p.z for p in bounds(part)) > 1.1:
            part.name = "Mandarin collar blouse | fitted base"
            blouse = part
        else:
            bpy.data.objects.remove(part, do_unlink=True)

    trousers = load_mesh("clothes/toigo_wool_pants/toigo_wool_pants.mhclo", "Clothes")
    trousers.name = "Charcoal wool trousers | fitted base"

    shoes = load_mesh("clothes/shoes01/shoes01.mhclo", "Clothes")
    shoes.name = "Black shoes | fitted base"
    assert blouse and trousers
    white = mat("Warm white cotton blouse", (.86, .85, .82), .83)
    powder = mat("Powder blue wool waistcoat", (.42, .54, .64), .87)
    black = mat("Black leather loafers", (.025, .027, .03), .36)
    silver = mat("Headset and badge silver", (.57, .61, .65), .25, .55)
    mic_mat = mat("Microphone capsule", (.32, .35, .36), .4, .2)
    recolor(blouse, white)
    recolor(shoes, black)
    if hair:
        shorten_front_bangs(hair)
    vest = make_vest(rig, powder)
    make_inner_placket(rig, white)

    # Clothing covers all but face/neck and hands; mask hidden skin to prevent
    # the default body from rendering through close-fitting trousers.
    visible = human.vertex_groups.new(name="Visible skin: head and hands")
    for vertex in human.data.vertices:
        x, y, z = vertex.co
        if z > 1.20 or (abs(x) > .36 and .55 < z < 1.15):
            visible.add([vertex.index], 1.0, "REPLACE")
    mask = human.modifiers.new("Hide skin beneath garments", "MASK")
    mask.vertex_group = visible.name

    # Small removable identity and headset details (separate objects, easy to refine).
    badge = add_uv_sphere("Museum badge", (.105, -.112, 1.13), (.020, .004, .020), silver, rig)
    boom = make_cylinder_between("Headset cheek boom", (-.092, -.010, 1.386), (-.047, -.158, 1.335), .0015, silver, rig)
    capsule = add_uv_sphere("Headset microphone", (-.047, -.158, 1.335), (.005, .005, .003), mic_mat, rig)
    bind_accessory(badge, rig, "spine01")
    bind_accessory(boom, rig, "head")
    bind_accessory(capsule, rig, "head")

    # Scale only the rig: every fitted asset is a child of it and remains editable.
    bpy.context.view_layer.update()
    members = [o for o in bpy.data.objects if o.type == "MESH"]
    zmin = min(p.z for o in members for p in bounds(o))
    zmax = max(p.z for o in members for p in bounds(o))
    rig.scale = (1.68 / (zmax - zmin),) * 3
    bpy.context.view_layer.update()
    members = [o for o in bpy.data.objects if o.type == "MESH"]
    zmin = min(p.z for o in members for p in bounds(o))
    zmax = max(p.z for o in members for p in bounds(o))
    rig.location.z -= zmin
    bpy.context.view_layer.update()
    print("CHARACTER_HEIGHT_METERS", round(zmax-zmin, 5), "SCALE", rig.scale.x)

    create_action(rig, "Idle | quiet breathing", {"spine02": (1.3, 0, 0), "head": (-.8, 0, 0)}, 72)
    create_action(rig, "Welcome | open palm", {"upperarm01.R": (10, -8, -24), "lowerarm01.R": (-12, 0, -24), "wrist.R": (0, 0, 8), "head": (3, 0, -5)}, 48)
    create_action(rig, "Explain | presenting exhibit", {"upperarm01.L": (8, 10, 35), "lowerarm01.L": (-25, 0, 25), "wrist.L": (0, 0, -12), "head": (2, 0, 5)}, 58)
    create_action(rig, "Listen | attentive nod", {"head": (8, 0, 0), "neck01": (3, 0, 0)}, 38)
    create_action(rig, "Answer | gentle emphasis", {"upperarm01.R": (7, 0, -16), "lowerarm01.R": (-13, 0, -18), "head": (2, 0, -3)}, 54)

    # The neutral base is saved; application code can drive ARKit shape keys and actions.
    scene.frame_set(1)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.render.resolution_x = 1000
    scene.render.resolution_y = 1400
    scene.render.resolution_percentage = 100
    scene.world.color = (.12, .12, .12)
    bpy.ops.object.camera_add(location=(2.2, -3.9, 1.75))
    camera = bpy.context.object
    camera.name = "Preview camera"
    camera.rotation_euler = (Vector((0, 0, .87)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 2.13
    scene.camera = camera
    for name, location, power, size in [
        ("Soft key", (1.5, -2.0, 2.5), 260, 2.3),
        ("Soft fill", (-2.0, -1.0, 1.7), 120, 2.5),
        ("Rim", (0.4, 2.0, 2.3), 150, 1.5),
    ]:
        bpy.ops.object.light_add(type="AREA", location=location)
        light = bpy.context.object
        light.name = name
        light.data.energy = power
        light.data.shape = "DISK"
        light.data.size = size
        light.rotation_euler = (Vector((0, 0, .9)) - light.location).to_track_quat("-Z", "Y").to_euler()

    # Save all texture data with the editable source file.
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / f"{PREFIX}.blend"))
    # Render a naturally resting pose, while retaining the neutral rig pose in
    # the editable source and exported GLB for clean animation blending.
    set_bone_pose(rig, {"upperarm01.L": (0, 0, -35), "upperarm01.R": (0, 0, 35)})
    bpy.context.view_layer.update()
    scene.render.filepath = str(OUT / f"{PREFIX}_preview.png")
    bpy.ops.render.render(write_still=True)
    camera.location = (1.0, -2.15, 1.6)
    camera.rotation_euler = (Vector((0, 0, 1.39)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.ortho_scale = .62
    scene.render.resolution_x = 1000
    scene.render.resolution_y = 1000
    scene.render.filepath = str(OUT / f"{PREFIX}_head_preview.png")
    bpy.ops.render.render(write_still=True)
    set_bone_pose(rig, {})
    bpy.context.view_layer.update()

    runtime_face = make_runtime_face_mesh(human, rig)
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    for obj in members:
        if obj != human:
            obj.select_set(True)
    runtime_face.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=str(OUT / f"{PREFIX}.glb"),
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_morph=True,
        export_skins=True,
    )
    print("DELIVERABLES", PREFIX, "ACTIONS", [a.name for a in bpy.data.actions])


if __name__ == "__main__":
    main()
