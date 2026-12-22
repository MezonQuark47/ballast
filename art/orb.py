# Renders the glass sphere for the site. Run headless:
#   blender -b -P orb.py -- <out dir> <width> <height> <samples> <liquid hex> <shot> [<shot> ...]
# Keep it to about 16 shots a run: after some 50 in one session Cycles started to draw the glass black.
# A shot is name:tilt:level. Tilt is in degrees, level is the liquid surface height (sphere radius is 1).
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from studio import *

shots = args[5:]
outer = ball("outer", 1.0, shell)
inner = ball("inner", 0.955, shell)
inner.data.flip_normals()
metal = ball("metal", 0.9562, steel, METAL_TOP, 0.018)

pool = None
for shot in shots:
    name, tilt, level = shot.split(":")
    tilt, level = math.radians(float(tilt)), float(level)
    x = tilt  # rolls without slipping, radius 1
    for ob in (outer, inner, metal):
        ob.location, ob.rotation_euler = (x, 0, 1), (0, tilt, 0)
    if pool:
        bpy.data.meshes.remove(pool.data)  # takes the object with it
        pool = None
    if level > -0.9:
        pool = ball("pool", 0.9555, liquid, level)
        pool.location = (x, 0, 1)
    scene.render.filepath = os.path.join(out, name + ".png")
    bpy.ops.render.render(write_still=True)
    print("done", name, flush=True)
