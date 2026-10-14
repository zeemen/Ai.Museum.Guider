import bpy, math, os
from mathutils import Vector
from math import radians

OUT = "/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman"
BLEND = os.path.join(OUT, "museum_reception_digital_human.blend")
GLB = os.path.join(OUT, "museum_reception_digital_human.glb")
PNG = os.path.join(OUT, "museum_reception_digital_human_preview.png")

bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)

def mat(name, color, metal=0.0, rough=.45):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    bs = next(node for node in m.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    bs.inputs["Base Color"].default_value = (*color, 1)
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Metallic"].default_value = metal
    return m

skin = mat("MAT_Skin", (.66, .38, .27), 0, .50)
skin2 = mat("MAT_SkinWarm", (.78, .49, .36), 0, .52)
white = mat("MAT_Blouse", (.92, .93, .92), 0, .38)
blue = mat("MAT_Vest_PowderBlue", (.45, .62, .73), 0, .42)
dark = mat("MAT_Trousers", (.085, .10, .12), 0, .50)
shoe = mat("MAT_Shoes", (.025, .025, .03), 0, .28)
hair = mat("MAT_Hair", (.012, .009, .008), 0, .32)
eye_w = mat("MAT_EyeWhite", (.96, .96, .93), 0, .22)
iris = mat("MAT_Iris", (.035, .018, .012), 0, .18)
mouth_mat = mat("MAT_Lips", (.42, .09, .08), 0, .40)
silver = mat("MAT_BadgeMetal", (.62, .72, .78), .65, .25)
blue_glow = mat("MAT_WristLight", (.15, .65, 1.0), .15, .18)

def smooth(obj):
    if obj.type == "MESH":
        for poly in obj.data.polygons:
            poly.use_smooth = True
    return obj

def uv(name, loc, scale, material, seg=32, rings=20):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, location=loc)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(material)
    return smooth(obj)

def cube(name, loc, scale, material, bevel=.03):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = obj.modifiers.new("Soft tailoring", "BEVEL")
        mod.width = bevel
        mod.segments = 3
    obj.data.materials.append(material)
    return obj

def cyl(name, loc, radius, depth, material, rot=(0, 0, 0), verts=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(material)
    smooth(obj)
    mod = obj.modifiers.new("Edge softening", "BEVEL")
    mod.width = .012
    mod.segments = 2
    return obj

def curve(name, points, bevel, material):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = bevel
    data.bevel_resolution = 3
    spline = data.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for bez, point in zip(spline.bezier_points, points):
        bez.co = point
        bez.handle_left_type = "AUTO"
        bez.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(material)
    return obj

# Realtime skeleton, human scale in meters.
arm_data = bpy.data.armatures.new("DH_Rig_Data")
arm = bpy.data.objects.new("DH_Rig", arm_data)
bpy.context.collection.objects.link(arm)
arm.show_in_front = True
arm.display_type = "WIRE"
arm_data.display_type = "OCTAHEDRAL"
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")

def bone(name, head, tail, parent=None):
    b = arm_data.edit_bones.new(name)
    b.head = head
    b.tail = tail
    if parent:
        b.parent = arm_data.edit_bones.get(parent)
    return b

bone("root", (0, 0, 0), (0, 0, .12))
bone("pelvis", (0, 0, .82), (0, 0, 1.03), "root")
bone("spine", (0, 0, 1.03), (0, 0, 1.25), "pelvis")
bone("chest", (0, 0, 1.25), (0, 0, 1.43), "spine")
bone("neck", (0, 0, 1.43), (0, 0, 1.52), "chest")
bone("head", (0, 0, 1.52), (0, 0, 1.75), "neck")
for side, sign in (("L", 1), ("R", -1)):
    bone("upper_arm." + side, (.24*sign, 0, 1.39), (.27*sign, 0, 1.15), "chest")
    bone("forearm." + side, (.27*sign, 0, 1.15), (.27*sign, 0, .94), "upper_arm." + side)
    bone("hand." + side, (.27*sign, 0, .94), (.27*sign, 0, .82), "forearm." + side)
    bone("thigh." + side, (.105*sign, 0, .91), (.105*sign, 0, .52), "pelvis")
    bone("shin." + side, (.105*sign, 0, .52), (.105*sign, 0, .13), "thigh." + side)
    bone("foot." + side, (.105*sign, 0, .13), (.105*sign, -.16, .08), "shin." + side)
bpy.ops.object.mode_set(mode="POSE")
for pb in arm.pose.bones:
    pb.rotation_mode = "XYZ"
bpy.ops.object.mode_set(mode="OBJECT")

def bone_parent(obj, bone_name):
    world = obj.matrix_world.copy()
    obj.parent = arm
    obj.parent_type = "BONE"
    obj.parent_bone = bone_name
    obj.matrix_world = world
    return obj

# Uniform and body, separated by bone for reliable realtime deformation/export.
bone_parent(cube("PelvisTailored", (0, 0, .91), (.20, .115, .13), dark, .045), "pelvis")
bone_parent(cube("BlouseTorso", (0, 0, 1.245), (.225, .12, .235), white, .065), "chest")
bone_parent(cyl("Collar", (0, 0, 1.455), .088, .055, white), "neck")
for sign in (-1, 1):
    x = .108 * sign
    vest = bone_parent(cube("VestPanel.L" if sign > 0 else "VestPanel.R", (x, -.126, 1.28), (.105, .025, .22), blue, .025), "chest")
    vest.rotation_euler[1] = radians(-4 * sign)
bone_parent(cube("BlousePlacket", (0, -.145, 1.30), (.018, .012, .20), white, .006), "chest")
bone_parent(cyl("MuseumBadge", (.13, -.158, 1.35), .032, .008, silver, (radians(90), 0, 0), 32), "chest")
curve("BadgeLogo", [Vector((.115, -.165, 1.35)), Vector((.13, -.168, 1.368)), Vector((.145, -.165, 1.35))], .003, dark)

for side, sign in (("L", 1), ("R", -1)):
    bone_parent(cyl("TrouserUpper." + side, (.105*sign, 0, .66), .102, .43, dark), "thigh." + side)
    bone_parent(cyl("TrouserLower." + side, (.105*sign, 0, .31), .086, .43, dark), "shin." + side)
    bone_parent(cube("Shoe." + side, (.105*sign, -.055, .07), (.095, .17, .055), shoe, .035), "foot." + side)
    bone_parent(cyl("SleeveUpper." + side, (.27*sign, 0, 1.27), .082, .27, white), "upper_arm." + side)
    bone_parent(cyl("SleeveLower." + side, (.27*sign, 0, 1.055), .068, .23, white), "forearm." + side)
    bone_parent(uv("Hand." + side, (.27*sign, 0, .90), (.065, .055, .105), skin2, 24, 16), "hand." + side)
    bone_parent(cyl("SmartWristLight." + side, (.27*sign, 0, .96), .074, .018, blue_glow), "forearm." + side)

bone_parent(cyl("Neck", (0, 0, 1.49), .072, .11, skin), "neck")
head = bone_parent(uv("Face", (0, -.003, 1.67), (.185, .158, .225), skin, 48, 32), "head")

# Facial shape keys: expression set plus common speech visemes.
basis = head.shape_key_add(name="Basis")
keys = {name: head.shape_key_add(name=name) for name in ("Smile", "Blink_L", "Blink_R", "Brow_Up", "Jaw_Open", "Viseme_A", "Viseme_O", "Viseme_E")}
for i, vertex in enumerate(basis.data):
    co = vertex.co
    front = co.y < -.10
    if front and -.11 < co.z < -.01:
        keys["Smile"].data[i].co.z += .020 * (abs(co.x) / .15)
        keys["Jaw_Open"].data[i].co.z -= .025
        keys["Viseme_A"].data[i].co.z -= .018
        keys["Viseme_O"].data[i].co.x *= .88
        keys["Viseme_E"].data[i].co.x *= 1.04
    if front and .015 < co.z < .09:
        if co.x > 0:
            keys["Blink_L"].data[i].co.z -= .025
        if co.x < 0:
            keys["Blink_R"].data[i].co.z -= .025
    if front and co.z > .08:
        keys["Brow_Up"].data[i].co.z += .012
keys["Smile"].value = .48
for prop in ("gaze_x", "gaze_y", "blink", "jaw", "viseme_A", "viseme_O", "viseme_E", "emotion_smile"):
    head[prop] = 0.0

for sign in (-1, 1):
    side = "L" if sign > 0 else "R"
    bone_parent(uv("Ear." + side, (.187*sign, 0, 1.675), (.028, .018, .052), skin2, 20, 12), "head")
    bone_parent(uv("Eye." + side, (.072*sign, -.145, 1.705), (.052, .020, .032), eye_w, 28, 16), "head")
    bone_parent(uv("Iris." + side, (.072*sign, -.164, 1.704), (.019, .008, .019), iris, 24, 12), "head")
    bone_parent(cube("Brow." + side, (.073*sign, -.162, 1.758), (.060, .006, .009), hair, .006), "head")
bone_parent(uv("Nose", (0, -.165, 1.655), (.032, .035, .048), skin2, 24, 16), "head")

verts = [(-.075, 0, .012), (-.025, -.004, .004), (.025, -.004, .004), (.075, 0, .012), (-.075, 0, -.012), (-.025, -.004, -.004), (.025, -.004, -.004), (.075, 0, -.012)]
faces = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6)]
mouth_mesh = bpy.data.meshes.new("MouthMesh")
mouth_mesh.from_pydata(verts, [], faces)
mouth_mesh.materials.append(mouth_mat)
mouth = bpy.data.objects.new("Mouth_Visemes", mouth_mesh)
bpy.context.collection.objects.link(mouth)
mouth.location = (0, -.166, 1.60)
bone_parent(mouth, "head")
mouth.shape_key_add(name="Basis")
for name in ("Smile", "Open", "A", "O", "E", "M_B_P"):
    shape = mouth.shape_key_add(name=name)
    for i, point in enumerate(shape.data):
        if name == "Smile":
            point.co.z += .018 * (abs(point.co.x) / .075)
        elif name in ("Open", "A"):
            point.co.z += .018 if i < 4 else -.018
        elif name == "O":
            point.co.x *= .48
            point.co.z *= 1.45
        elif name == "E":
            point.co.x *= 1.20
            point.co.z *= .65
        elif name == "M_B_P":
            point.co.z *= .15
mouth.data.shape_keys.key_blocks["Smile"].value = .55

# Short bob hairstyle and headset from the supplied turnaround.
bone_parent(uv("HairCap", (0, .008, 1.735), (.195, .17, .195), hair, 40, 24), "head")
for sign in (-1, 1):
    bone_parent(uv("HairSide.L" if sign > 0 else "HairSide.R", (.155*sign, .01, 1.63), (.06, .15, .17), hair, 28, 18), "head")
for x in (-.10, -.035, .035, .10):
    lock = bone_parent(uv("Fringe_%+.2f" % x, (x, -.145, 1.80), (.06, .032, .095), hair, 24, 14), "head")
    lock.rotation_euler[1] = radians(10 * x / .1)
bone_parent(curve("HeadsetBand", [Vector((-.19, 0, 1.72)), Vector((-.18, .06, 1.84)), Vector((.02, .10, 1.89)), Vector((.18, .05, 1.76))], .006, silver), "head")
bone_parent(curve("MicBoom", [Vector((-.18, -.01, 1.68)), Vector((-.16, -.12, 1.63)), Vector((-.105, -.17, 1.61))], .004, silver), "head")
bone_parent(uv("MicCapsule", (-.10, -.17, 1.61), (.018, .014, .018), shoe, 20, 12), "head")

arm["rig_profile"] = "RealtimeMuseumGuide_v1"
arm["facial_system"] = "ShapeKeys_ARKitSubset"
arm["speech_visemes"] = "A,O,E,M_B_P"
arm["supported_actions"] = "Idle_Friendly,Welcome_Gesture,Explain_Point,Answer_Nod,Listening"

# A single export-safe action with named timeline sections.
scene = bpy.context.scene
scene.frame_start = 1
scene.frame_end = 180
arm.animation_data_create()

def key(frame, bone_name, rot=(0, 0, 0), loc=None):
    pb = arm.pose.bones[bone_name]
    pb.rotation_euler = tuple(radians(x) for x in rot)
    if loc is not None:
        pb.location = loc
    pb.keyframe_insert("rotation_euler", frame=frame)
    if loc is not None:
        pb.keyframe_insert("location", frame=frame)

def marker(name, frame):
    scene.timeline_markers.new(name, frame=frame)

for frame in (1, 35, 70, 105, 140, 180):
    for pb in arm.pose.bones:
        pb.rotation_euler = (0, 0, 0)
        pb.location = (0, 0, 0)
        pb.keyframe_insert("rotation_euler", frame=frame)
        pb.keyframe_insert("location", frame=frame)
marker("Idle_Friendly", 1)
key(1, "head", (0, 0, -2)); key(18, "head", (2, 0, 2)); key(34, "head", (0, 0, -2)); key(18, "chest", (0, 0, 1))
marker("Welcome_Gesture", 35)
key(48, "upper_arm.R", (8, -8, -35)); key(48, "forearm.R", (-25, 0, -18)); key(48, "hand.R", (0, 0, -8)); key(58, "upper_arm.R", (5, -5, -28)); key(58, "forearm.R", (-18, 0, -10)); key(69, "upper_arm.R")
marker("Explain_Point", 70)
key(82, "upper_arm.L", (15, 5, 42)); key(82, "forearm.L", (-28, 0, 18)); key(92, "hand.L", (0, 0, 12)); key(104, "upper_arm.L")
marker("Answer_Nod", 105)
key(114, "head", (8, 0, 0)); key(122, "head", (-4, 0, 0)); key(130, "head", (7, 0, 0)); key(139, "head")
marker("Listening", 140)
key(150, "head", (1, 0, -7)); key(150, "chest", (0, 0, -2)); key(165, "head", (-1, 0, -5)); key(179, "head")
if arm.animation_data and arm.animation_data.action:
    arm.animation_data.action.name = "AI_Gesture_Library"

# Presentation set.
bpy.ops.mesh.primitive_plane_add(size=10, location=(0, 0, 0))
ground = bpy.context.object
ground.name = "Museum_Floor"
ground.data.materials.append(mat("MAT_Floor", (.16, .18, .20), 0, .60))
bpy.ops.mesh.primitive_plane_add(size=8, location=(0, 1.6, 2), rotation=(radians(90), 0, 0))
backdrop = bpy.context.object
backdrop.name = "Backdrop"
backdrop.data.materials.append(mat("MAT_Backdrop", (.035, .045, .055), 0, .65))

def track(obj, point):
    obj.rotation_euler = (Vector(point) - obj.location).to_track_quat("-Z", "Y").to_euler()

bpy.ops.object.camera_add(location=(3.0, -5.8, 2.6))
camera = bpy.context.object
camera.name = "Camera_Preview"
scene.camera = camera
camera.data.lens = 65
track(camera, (0, 0, 1.0))
for name, light_type, loc, energy, size in (
    ("Key_Softbox", "AREA", (-2.5, -3.0, 4.2), 900, 3.0),
    ("Fill", "AREA", (2.8, -1.8, 2.7), 550, 2.2),
    ("Rim", "AREA", (0, 2.2, 3.2), 800, 2.0),
):
    bpy.ops.object.light_add(type=light_type, location=loc)
    light = bpy.context.object
    light.name = name
    light.data.energy = energy
    light.data.shape = "DISK"
    light.data.size = size
    track(light, (0, 0, 1.2))

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 700
scene.render.resolution_y = 900
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = PNG
scene.world.color = (.02, .025, .035)
scene["asset_name"] = "Museum Reception Digital Human"
scene["source_reference"] = "jimeng-2026-09-27-5193 character turnaround"
scene["realtime_ready_notes"] = "1.7m scale; named bones; facial shape keys; gesture timeline markers; GLB export"
scene.frame_set(1)
bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
head.select_set(True)
bpy.context.view_layer.objects.active = arm

bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.render.render(write_still=True)
try:
    bpy.ops.export_scene.gltf(filepath=GLB, export_format="GLB", export_animations=True, export_morph=True, export_yup=True)
except Exception as exc:
    print("GLB export warning:", exc)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
print("DIGITAL_HUMAN_DONE", BLEND, GLB, PNG)
