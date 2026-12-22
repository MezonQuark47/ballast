# Renders one still per limit, in the same studio as the sphere.
#   blender -b -P limits.py -- <out dir> <width> <height> <samples> <liquid hex> <still> [<still> ...]
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from studio import *

bump.inputs["Strength"].default_value = 0  # the lathe rings belong to the sphere only


def smooth(ob, mat, bevel=0.0):
    ob.data.materials.append(mat)
    if bevel:
        b = ob.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = bevel, 5, "ANGLE", 0.6
    for p in ob.data.polygons:
        p.use_smooth = abs(p.normal.z) < 0.99 or ob.name.startswith("Sphere")
    return ob


def rod(x, y, z, r, h, mat, bevel=0.02):
    bpy.ops.mesh.primitive_cylinder_add(vertices=160, radius=r, depth=h, location=(x, y, z + h / 2))
    return smooth(bpy.context.object, mat, bevel)


def box(x, y, z, sx, sy, sz, mat, bevel=0.02):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z + sz / 2))
    ob = bpy.context.object
    ob.scale = (sx, sy, sz)
    bpy.ops.object.transform_apply(scale=True)
    ob.data.materials.append(mat)
    b = ob.modifiers.new("bevel", "BEVEL")
    b.width, b.segments = bevel, 4
    return ob


def bead(x, y, z, r, mat, parts=48):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=parts * 2, ring_count=parts, radius=r, location=(x, y, z))
    ob = bpy.context.object
    ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def jar(x, y, r, h, wall=0.05):
    rod(x, y, 0, r, h, shell, 0.03)
    hole = rod(x, y, wall, r - wall, h, shell, 0)
    hole.data.flip_normals()


def cash():
    # A piston that stops with a fifth of the cylinder still full.
    r, h = 0.62, 2.0
    outer, inner = rod(0, 0, 0, r, h, shell, 0.03), rod(0, 0, 0.06, r - 0.055, h - 0.03, shell, 0)
    inner.data.flip_normals()
    rod(0, 0, 0.055, r - 0.0545, 0.40, jade, 0)
    rod(0, 0, 0.46, r - 0.062, 0.62, steel, 0.02)
    rod(0, 0, 1.08, 0.11, 1.25, steel, 0.01)
    rod(0, 0, 2.33, 0.34, 0.1, steel, 0.03)


def cap():
    # Columns of different heights. None passes the glass.
    for x, h in ((-1.05, 0.62), (-0.35, 1.3), (0.35, 0.95), (1.05, 1.3)):
        rod(x, 0, 0, 0.27, h, steel, 0.025)
    box(0, 0, 1.31, 3.0, 0.95, 0.13, jade, 0.03)


def loss():
    # One small step down, then a stop.
    for i, h in enumerate((1.25, 1.05, 0.7, 0.35)):
        box(-1.2 + i * 0.8, 0, 0, 0.8, 1.2, h, paper, 0.012)
    bead(-0.52, 0, 1.05 + 0.3, 0.3, steel, 96)
    rod(-0.1, 0, 1.05, 0.055, 0.62, enamel, 0.02)


def cost():
    # One in a thousand.
    for i in range(40):
        for j in range(25):
            special = (i, j) == (26, 9)
            bead(-1.95 + i * 0.1, -1.2 + j * 0.115, 0.043, 0.043, enamel if special else steel, 14)


views = {
    "cash": ((0, -11.5, 2.9), (0, 0, 1.2), 78),
    "cap": ((-3.4, -11, 3.4), (0, 0, 0.75), 84),
    "loss": ((2.2, -11, 3.6), (0.0, 0, 0.78), 84),
    "cost": ((0, -9.5, 7.2), (0, 0.05, 0.02), 84),
}
keep = set(bpy.data.objects)
for still in args[5:]:
    for ob in [o for o in bpy.data.objects if o not in keep]:
        bpy.data.objects.remove(ob)
    globals()[still]()
    at, look, cam.lens = views[still]
    cam_ob.location = at
    cam_ob.rotation_euler = (Vector(look) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(out, still + ".png")
    bpy.ops.render.render(write_still=True)
    print("done", still, flush=True)
