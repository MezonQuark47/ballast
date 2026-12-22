# The studio every render shares: materials, light, paper and camera.
import bpy, bmesh, math, sys, os

args = sys.argv[sys.argv.index("--") + 1:]
out, W, H, spp, tint = args[0], int(args[1]), int(args[2]), int(args[3]), args[4]
METAL_TOP = -0.13

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
for kind in ("OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = kind
        break
    except TypeError:
        pass
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type != "CPU"
c = scene.cycles
c.device, c.samples, c.use_denoising = "GPU", spp, True
c.max_bounces, c.transmission_bounces, c.glossy_bounces, c.transparent_max_bounces = 24, 20, 8, 16
c.caustics_refractive = c.caustics_reflective = True
c.blur_glossy, c.sample_clamp_indirect = 0.4, 6
scene.render.resolution_x, scene.render.resolution_y = W, H
scene.render.use_persistent_data = True
scene.view_settings.view_transform = "AgX"
scene.view_settings.exposure = 0.62
scene.view_settings.look = "AgX - Punchy"
scene.render.image_settings.file_format = "PNG"


def srgb(hexa):
    v = [int(hexa.lstrip("#")[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in v] + [1]


def material(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes
    n.clear()
    return m, n, m.node_tree.links, n.new("ShaderNodeOutputMaterial")


def glass(name, ior):
    m, n, l, o = material(name)
    g = n.new("ShaderNodeBsdfGlass")
    g.inputs["IOR"].default_value, g.inputs["Roughness"].default_value = ior, 0
    l.new(g.outputs[0], o.inputs["Surface"])
    return m, n, l, o


shell, *_ = glass("glass", 1.47)

def tinted(name, density, glow_by):
    m, n, l, o = glass(name, 1.34)
    a = n.new("ShaderNodeVolumeAbsorption")
    a.inputs["Color"].default_value, a.inputs["Density"].default_value = srgb(tint), density
    glow = n.new("ShaderNodeEmission")
    glow.inputs["Color"].default_value, glow.inputs["Strength"].default_value = srgb(tint), glow_by
    both = n.new("ShaderNodeAddShader")
    l.new(a.outputs[0], both.inputs[0]); l.new(glow.outputs[0], both.inputs[1])
    l.new(both.outputs[0], o.inputs["Volume"])
    return m


liquid = tinted("liquid", 2.2, 0.34)
jade = tinted("jade", 5, 1.0)  # the same colour for small parts, which light crosses quickly

enamel, n, l, o = material("enamel")
b = n.new("ShaderNodeBsdfPrincipled")
b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value = srgb(tint), 0.12
l.new(b.outputs[0], o.inputs["Surface"])

# Steel turned on a lathe: fine rings on the flat face, polished round the side.
steel, n, l, o = material("steel")
b = n.new("ShaderNodeBsdfPrincipled")
b.inputs["Base Color"].default_value = (0.2, 0.207, 0.22, 1)
b.inputs["Metallic"].default_value, b.inputs["Roughness"].default_value = 1, 0.09
pos = n.new("ShaderNodeTexCoord")
sep = n.new("ShaderNodeSeparateXYZ")
flat = n.new("ShaderNodeCombineXYZ")
length = n.new("ShaderNodeVectorMath"); length.operation = "LENGTH"
rings = n.new("ShaderNodeMath"); rings.operation = "MULTIPLY"; rings.inputs[1].default_value = 420
wave = n.new("ShaderNodeMath"); wave.operation = "SINE"
bump = n.new("ShaderNodeBump"); bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = 0.12, 0.004
l.new(pos.outputs["Object"], sep.inputs[0])
l.new(sep.outputs["X"], flat.inputs["X"]); l.new(sep.outputs["Y"], flat.inputs["Y"])
l.new(flat.outputs[0], length.inputs[0]); l.new(length.outputs["Value"], rings.inputs[0])
l.new(rings.outputs[0], wave.inputs[0])
face = n.new("ShaderNodeMath"); face.operation = "GREATER_THAN"; face.inputs[1].default_value = METAL_TOP - 0.004
only = n.new("ShaderNodeMath"); only.operation = "MULTIPLY"
l.new(sep.outputs["Z"], face.inputs[0]); l.new(wave.outputs[0], only.inputs[0]); l.new(face.outputs[0], only.inputs[1])
l.new(only.outputs[0], bump.inputs["Height"])
l.new(bump.outputs[0], b.inputs["Normal"]); l.new(b.outputs[0], o.inputs["Surface"])

paper, n, l, o = material("paper")
b = n.new("ShaderNodeBsdfPrincipled")
b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value = srgb("#e4e6e3"), 0.5
l.new(b.outputs[0], o.inputs["Surface"])


def ball(name, radius, mat, top=None, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=256, v_segments=128, radius=radius)
    if top is not None:
        cut = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, top), plane_no=(0, 0, 1), clear_outer=True)
        rim = [e for e in cut["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
        bmesh.ops.contextual_create(bm, geom=rim)
        if bevel:
            bmesh.ops.bevel(bm, geom=[e for e in bm.edges if len(e.link_faces) == 2 and all(abs(v.co.z - top) < 1e-5 for v in e.verts)], offset=bevel, segments=5, profile=0.5, affect="EDGES")
    me = bpy.data.meshes.new(name)
    for f in bm.faces:
        f.smooth = len(f.verts) < 10
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob


# Seamless studio paper.
bpy.ops.mesh.primitive_plane_add(size=1)
floor = bpy.context.object
bm = bmesh.new()
rows = [(-14, 0)] + [(6 + 5 * math.sin(t), 5 - 5 * math.cos(t)) for t in [i * math.pi / 2 / 24 for i in range(25)]] + [(11, 22)]
prev = None
for y, z in rows:
    pair = [bm.verts.new((x, y, z)) for x in (-30, 30)]
    if prev:
        bm.faces.new((prev[0], prev[1], pair[1], pair[0])).smooth = True
    prev = pair
bm.to_mesh(floor.data)
floor.data.materials.append(paper)


def panel(loc, size, power, look=(0, 0, 1), color=(1, 1, 1)):
    d = bpy.data.lights.new("panel", "AREA")
    d.shape, d.size, d.size_y, d.energy, d.color = "RECTANGLE", size[0], size[1], power, color
    ob = bpy.data.objects.new("panel", d)
    scene.collection.objects.link(ob)
    ob.location = loc
    from mathutils import Vector
    ob.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


panel((-4.6, -1.2, 4.6), (3.2, 4.5), 520)
panel((4.8, 0.6, 2.6), (0.9, 5), 190)
panel((0, 4.2, 6.5), (10, 3), 760, (0, 6, 3))
panel((0, -6, 7), (9, 4), 220)
world = bpy.data.worlds.new("w")
scene.world = world
world.use_nodes = True
bg = next(x for x in world.node_tree.nodes if x.type == "BACKGROUND")
bg.inputs[0].default_value, bg.inputs[1].default_value = (0.86, 0.9, 0.93, 1), 0.42

# Black cards just out of frame give the clear glass its dark edges.
black, n, l, o = material("black")
b = n.new("ShaderNodeBsdfDiffuse"); b.inputs[0].default_value = (0.01, 0.01, 0.012, 1)
l.new(b.outputs[0], o.inputs["Surface"])
for x in (-5.6, 5.6):
    bpy.ops.mesh.primitive_plane_add(size=1, location=(x, 1.5, 1.6), rotation=(0, math.pi / 2, 0))
    card = bpy.context.object
    card.scale = (4.4, 4.2, 1)
    card.data.materials.append(black)
    card.visible_camera = card.visible_shadow = card.visible_diffuse = False

cam = bpy.data.cameras.new("cam")
cam.lens = 78
cam.shift_x = float(os.environ.get("SHIFT", 0))
cam.shift_y = 0.012
cam_ob = bpy.data.objects.new("cam", cam)
scene.collection.objects.link(cam_ob)
cam_ob.location = (0, -11.5, 2.75)
from mathutils import Vector
cam_ob.rotation_euler = (Vector((0, 0, 1.0)) - cam_ob.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam_ob

