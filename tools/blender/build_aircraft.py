"""Procedural Blender 4.0.2 asset builder for Raken Flight Simulator (Upgrade Pass 3).

Uses bmesh lofted super-ellipse cross-sections for streamlined helicopter & airplane fuselages,
Fenestron tail-rotor shroud, articulated swashplate, nav/strobe beacons, and clearly visible
1st-person cockpit cyclic/collective/stick/pedals in Three.js Y-up / -Z-forward coords
(Blender +X -> glTF +X Right, Blender +Z -> glTF +Y Up, Blender +Y -> glTF -Z Forward).
"""

import math
import os
import bpy
import bmesh

OUT_DIR = "/home/tussie/prosjekter/raken-sim/public/assets"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, metallic=0.1, roughness=0.45, alpha=1.0, emission=None, emission_strength=1.4):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, alpha)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if alpha < 0.99:
        mat.blend_method = "BLEND"
        bsdf.inputs["Alpha"].default_value = alpha
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def set_smooth(obj):
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def add_box(name, size, loc, mat, parent=None, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (size[0], size[1], size[2])
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def add_cyl(name, radius, depth, loc, mat, parent=None, rot=(0, 0, 0), verts=20):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def add_sphere(name, radius, loc, mat, parent=None, scale=(1, 1, 1), segs=16):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=10, radius=radius, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def add_torus(name, major_r, minor_r, loc, mat, parent=None, rot=(0, 0, 0), major_segs=28, minor_segs=10):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=major_segs,
        minor_segments=minor_segs,
        major_radius=major_r,
        minor_radius=minor_r,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def add_empty(name, loc=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.location = loc
    bpy.context.collection.objects.link(empty)
    if parent:
        empty.parent = parent
    return empty


def add_lofted_shell(name, stations, mat, parent=None, segs=20, super_exp=0.72, cap_ends=True):
    """Lofts a smooth super-ellipse cross-section hull along Y stations.
    Each station: (y, rx, rz_top, rz_bot, z_center)
    """
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for (y, rx, rz_top, rz_bot, zc) in stations:
        ring = []
        for i in range(segs):
            ang = (i / segs) * math.tau
            ca = math.cos(ang)
            sa = math.sin(ang)
            rz = rz_top if sa >= 0 else rz_bot
            x = math.copysign(abs(ca) ** super_exp, ca) * rx
            z = zc + math.copysign(abs(sa) ** super_exp, sa) * rz
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if cap_ends and len(rings) >= 2:
        bm.faces.new(tuple(reversed(rings[0])))
        bm.faces.new(tuple(rings[-1]))

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def build_instrument_quad(name, width, height, loc, tilt_rad, mat, parent=None):
    """Creates a UV-mapped quad facing Blender -Y (pilot looking +Y sees front face)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hw = width * 0.5
    hh = height * 0.5
    v0 = bm.verts.new((-hw, 0, -hh))
    v1 = bm.verts.new((hw, 0, -hh))
    v2 = bm.verts.new((hw, 0, hh))
    v3 = bm.verts.new((-hw, 0, hh))
    face = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = (tilt_rad, 0, 0)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def build_helicopter():
    clear_scene()
    root = add_empty("HeliRoot")

    mat_paint_red = make_mat("PaintRed", (0.78, 0.10, 0.09), metallic=0.28, roughness=0.24)
    mat_paint_white = make_mat("PaintWhite", (0.91, 0.92, 0.94), metallic=0.18, roughness=0.28)
    mat_carbon = make_mat("CarbonDark", (0.07, 0.08, 0.10), metallic=0.2, roughness=0.52)
    mat_metal = make_mat("MetalBrushed", (0.50, 0.53, 0.57), metallic=0.88, roughness=0.24)
    mat_titanium = make_mat("Titanium", (0.28, 0.30, 0.33), metallic=0.92, roughness=0.32)
    mat_glass = make_mat("CanopyGlass", (0.62, 0.80, 0.92), metallic=0.05, roughness=0.06, alpha=0.14)
    mat_blade = make_mat("RotorBlade", (0.10, 0.11, 0.13), metallic=0.15, roughness=0.38)
    mat_blade_tip = make_mat("RotorTip", (0.95, 0.72, 0.05), metallic=0.05, roughness=0.35)
    mat_seat = make_mat("SeatFabric", (0.14, 0.15, 0.18), metallic=0.0, roughness=0.84)
    mat_screen = make_mat("InstrumentScreenMat", (0.85, 0.88, 0.90), metallic=0.0, roughness=0.22, emission=(0.12, 0.20, 0.28), emission_strength=1.05)
    mat_nav_red = make_mat("NavRed", (1.0, 0.12, 0.10), roughness=0.2, emission=(1.0, 0.1, 0.1), emission_strength=2.2)
    mat_nav_green = make_mat("NavGreen", (0.10, 1.0, 0.32), roughness=0.2, emission=(0.1, 1.0, 0.3), emission_strength=2.2)
    mat_strobe = make_mat("StrobeWhite", (1.0, 0.95, 0.90), roughness=0.15, emission=(1.0, 0.92, 0.85), emission_strength=3.5)

    # --- SCULPTED LOFTED LOWER CABIN BELLY + NOSE CONE (Leaves upper canopy & chin windows wide open!) ---
    add_lofted_shell(
        "BellyNoseShell",
        [
            (2.38, 0.26, 0.10, 0.10, -0.24),
            (2.12, 0.62, 0.16, 0.16, -0.28),
            (1.65, 0.78, 0.18, 0.22, -0.32),
            (0.60, 0.85, 0.18, 0.26, -0.32),
            (-0.45, 0.85, 0.22, 0.26, -0.30),
            (-1.25, 0.72, 0.24, 0.24, -0.22),
        ],
        mat_paint_red,
        root,
        segs=22,
        super_exp=0.72,
    )

    # Interior cabin floor & center nose chin divider
    add_box("CabinFloor", (1.56, 2.55, 0.08), (0, 0.22, -0.22), mat_carbon, root)
    add_box("NoseChinBeam", (0.28, 0.88, 0.12), (0, 1.72, -0.25), mat_carbon, root)
    add_box("ChinGlass_L", (0.50, 0.68, 0.014), (-0.44, 1.78, -0.24), mat_glass, root, rot=(0.14, 0, 0))
    add_box("ChinGlass_R", (0.50, 0.68, 0.014), (0.44, 1.78, -0.24), mat_glass, root, rot=(0.14, 0, 0))

    # --- SCULPTED AFT CABIN, TURBINE COWLING & TAPERED TAILBOOM ---
    add_lofted_shell(
        "AftCabinCowling",
        [
            (-0.42, 0.85, 1.48, 0.30, 0.0),
            (-0.75, 0.83, 1.46, 0.28, 0.04),
            (-1.25, 0.72, 1.38, 0.18, 0.14),
            (-1.75, 0.50, 1.18, 0.04, 0.24),
            (-2.15, 0.32, 0.86, 0.0, 0.34),
        ],
        mat_paint_white,
        root,
        segs=22,
        super_exp=0.76,
    )
    add_lofted_shell(
        "UpperEngineFairing",
        [
            (0.95, 0.56, 0.14, 0.02, 1.24),
            (0.20, 0.66, 0.26, 0.04, 1.26),
            (-0.65, 0.66, 0.36, 0.06, 1.26),
            (-1.45, 0.52, 0.32, 0.06, 1.24),
            (-1.95, 0.26, 0.22, 0.04, 1.14),
        ],
        mat_paint_red,
        root,
        segs=18,
        super_exp=0.75,
    )
    add_cyl("TurbineExhaust", 0.16, 0.70, (0, -1.90, 1.14), mat_titanium, root, rot=(math.radians(80), 0, 0))
    add_box("RoofCanopyFrame", (1.28, 1.25, 0.07), (0, 0.48, 1.25), mat_carbon, root)

    # Canopy structural pillars & Wet Compass pod
    add_cyl("Pillar_FrontL", 0.028, 1.28, (-0.72, 1.54, 0.48), mat_carbon, root, rot=(math.radians(-45), 0, 0), verts=12)
    add_cyl("Pillar_FrontR", 0.028, 1.28, (0.72, 1.54, 0.48), mat_carbon, root, rot=(math.radians(-45), 0, 0), verts=12)
    add_cyl("Pillar_Center", 0.020, 1.22, (0.0, 1.60, 0.52), mat_carbon, root, rot=(math.radians(-46), 0, 0), verts=10)
    add_cyl("Pillar_SideL", 0.028, 1.22, (-0.79, 0.40, 0.65), mat_carbon, root, rot=(math.radians(8), 0, 0), verts=12)
    add_cyl("Pillar_SideR", 0.028, 1.22, (0.79, 0.40, 0.65), mat_carbon, root, rot=(math.radians(8), 0, 0), verts=12)
    add_box("OverheadConsole", (0.24, 0.48, 0.08), (0, 0.95, 1.19), mat_carbon, root)
    add_cyl("WetCompass", 0.042, 0.07, (0.06, 1.18, 1.02), mat_titanium, root, verts=12)

    # Pilot & Co-pilot seats
    for side, sx in (("PilotSeatR", 0.36), ("CopilotSeatL", -0.36)):
        add_box(f"{side}_Cushion", (0.44, 0.46, 0.09), (sx, 0.35, -0.14), mat_seat, root)
        add_box(f"{side}_Back", (0.42, 0.09, 0.66), (sx, 0.12, 0.22), mat_seat, root, rot=(math.radians(-12), 0, 0))
        add_box(f"{side}_Headrest", (0.22, 0.09, 0.17), (sx, 0.05, 0.61), mat_seat, root)

    # Center console & Glareshield EFIS (right in front of pilot at X=+0.34, eye at Y=0.32, Z=0.56)
    add_box("CenterConsole", (0.24, 0.78, 0.22), (0, 1.20, -0.10), mat_carbon, root)
    add_box("InstrumentHood", (0.78, 0.30, 0.32), (0.26, 1.38, 0.26), mat_carbon, root, rot=(math.radians(-14), 0, 0))
    add_box("InstrumentBezel", (0.74, 0.04, 0.30), (0.26, 1.22, 0.26), mat_titanium, root, rot=(math.radians(-16), 0, 0))
    build_instrument_quad("InstrumentScreen", 0.70, 0.265, (0.26, 1.195, 0.26), math.radians(-16), mat_screen, root)

    # --- VISIBLE 1ST-PERSON ARTICULATED FLIGHT CONTROLS ---
    # 1. Cyclic Stick: raised ergonomic grip clearly visible below EFIS bottom bezel!
    cyclic_pivot = add_empty("CockpitCyclic", (0.35, 0.88, -0.20), root)
    add_cyl("CyclicShaft", 0.015, 0.34, (0, 0.02, 0.17), mat_metal, cyclic_pivot, rot=(math.radians(6), 0, 0), verts=12)
    add_cyl("CyclicGrip", 0.022, 0.11, (0, 0.03, 0.35), mat_carbon, cyclic_pivot, rot=(math.radians(-16), 0, 0), verts=12)
    add_sphere("CyclicHat", 0.013, (0, 0.02, 0.405), mat_paint_red, cyclic_pivot, segs=10)
    add_box("CyclicBoot", (0.09, 0.09, 0.07), (0, 0, 0.02), mat_carbon, cyclic_pivot)

    # 2. Collective Lever: angled into lower-left peripheral of pilot right seat so collective pull is visible in 1P!
    collective_pivot = add_empty("CockpitCollective", (0.09, 0.34, -0.12), root)
    add_cyl("CollectiveArm", 0.018, 0.56, (0, 0.26, 0.12), mat_metal, collective_pivot, rot=(math.radians(74), 0, 0), verts=12)
    add_cyl("CollectiveGrip", 0.026, 0.15, (0, 0.51, 0.19), mat_blade_tip, collective_pivot, rot=(math.radians(74), 0, 0), verts=12)
    add_box("CollectiveSwitchHead", (0.065, 0.075, 0.055), (0, 0.60, 0.22), mat_paint_red, collective_pivot)

    # 3. Anti-Torque Pedals
    pedal_l = add_empty("CockpitPedalL", (0.23, 1.48, -0.18), root)
    add_box("PedalPadL", (0.10, 0.04, 0.14), (0, 0, 0.06), mat_metal, pedal_l, rot=(math.radians(-22), 0, 0))
    pedal_r = add_empty("CockpitPedalR", (0.49, 1.48, -0.18), root)
    add_box("PedalPadR", (0.10, 0.04, 0.14), (0, 0, 0.06), mat_metal, pedal_r, rot=(math.radians(-22), 0, 0))

    # --- TAPERED TAILBOOM, HORIZONTAL STAB, SWEPT FIN & FENESTRON SHROUD ---
    add_lofted_shell(
        "TailBoom",
        [
            (-1.95, 0.28, 0.30, 0.26, 0.46),
            (-3.40, 0.21, 0.21, 0.20, 0.45),
            (-5.00, 0.15, 0.16, 0.15, 0.44),
            (-6.10, 0.13, 0.22, 0.16, 0.46),
        ],
        mat_paint_white,
        root,
        segs=16,
        super_exp=0.95,
    )
    add_box("HorizStab", (2.25, 0.42, 0.05), (0, -5.55, 0.47), mat_paint_red, root)
    for sx in (-1.12, 1.12):
        add_box(f"EndPlate_{sx:.1f}", (0.04, 0.36, 0.30), (sx, -5.55, 0.50), mat_paint_red, root)

    add_box("VertFin", (0.08, 0.72, 1.32), (0, -6.48, 0.88), mat_paint_red, root, rot=(math.radians(18), 0, 0))
    # Circular Fenestron tail-rotor shroud
    add_torus("FenestronShroud", 0.52, 0.09, (0, -6.15, 0.45), mat_paint_red, root, rot=(0, math.radians(90), 0))
    add_box("TailSkidStinger", (0.038, 0.72, 0.038), (0, -6.28, 0.02), mat_metal, root, rot=(math.radians(-28), 0, 0))

    # Landing Skids
    for sx in (-1.05, 1.05):
        add_cyl(f"SkidTube_{sx:.2f}", 0.042, 3.25, (sx, 0.10, -0.88), mat_metal, root, rot=(math.radians(90), 0, 0), verts=14)
        add_cyl(f"SkidTip_{sx:.2f}", 0.040, 0.36, (sx, 1.78, -0.78), mat_paint_red, root, rot=(math.radians(52), 0, 0), verts=12)
    for cy in (-1.05, 0.95):
        add_cyl(f"CrossTube_{cy:.2f}", 0.036, 2.15, (0, cy, -0.56), mat_metal, root, rot=(0, math.radians(90), 0), verts=12)
        for sx in (-0.82, 0.82):
            add_cyl(f"Strut_{cy:.1f}_{sx:.1f}", 0.030, 0.45, (sx * 1.12, cy, -0.72), mat_metal, root, rot=(0, math.radians(32 * (-1 if sx < 0 else 1)), 0), verts=10)

    # Nav lights & flashing StrobeBeacon on fin tip
    add_sphere("NavLightPort", 0.045, (-1.14, -5.55, 0.50), mat_nav_red, root, segs=10)
    add_sphere("NavLightStbd", 0.045, (1.14, -5.55, 0.50), mat_nav_green, root, segs=10)
    add_sphere("StrobeBeacon", 0.065, (0, -6.72, 1.54), mat_strobe, root, segs=10)

    # --- MAIN ROTOR MAST, SWASHPLATE & 3 ARTICULATED BLADES ---
    main_hub = add_empty("MainRotorHub", (0, 0.0, 1.85), root)
    add_cyl("RotorMast", 0.088, 0.58, (0, 0, -0.22), mat_titanium, main_hub, verts=16)
    add_cyl("SwashplateLower", 0.22, 0.045, (0, 0, -0.24), mat_metal, main_hub, verts=18)
    add_cyl("SwashplateUpper", 0.21, 0.040, (0, 0, -0.17), mat_titanium, main_hub, verts=18)
    add_cyl("RotorCap", 0.25, 0.16, (0, 0, 0.06), mat_carbon, main_hub, verts=18)

    for i in range(3):
        ang = (i * 2.0 * math.pi) / 3.0
        b_arm = add_empty(f"BladePivot_{i}", (0, 0, 0.02), main_hub)
        b_arm.rotation_euler = (0, 0, ang)
        add_cyl(f"PitchLink_{i}", 0.014, 0.18, (0.05, 0.17, -0.09), mat_metal, b_arm, verts=8)
        b_obj = add_box(f"Blade_{i}", (0.24, 4.95, 0.026), (0, 2.75, 0.0), mat_blade, b_arm)
        add_box(f"BladeTip_{i}", (0.242, 0.36, 0.028), (0, 5.10, 0.0), mat_blade_tip, b_obj.parent)

    # --- TAIL ROTOR HUB INSIDE FENESTRON ---
    tail_hub = add_empty("TailRotorHub", (-0.12, -6.15, 0.45), root)
    add_cyl("TailGearbox", 0.085, 0.18, (0.08, 0, 0), mat_titanium, tail_hub, rot=(0, math.radians(90), 0), verts=14)
    for i in range(4):
        ang = (i * math.pi) / 2.0
        tb = add_box(f"TailBlade_{i}", (0.016, 0.08, 0.40), (-0.02, math.sin(ang) * 0.22, math.cos(ang) * 0.22), mat_blade, tail_hub, rot=(ang, 0, 0))

    out_path = os.path.join(OUT_DIR, "heli_h125.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print("EXPORTED:", out_path)


def build_airplane():
    clear_scene()
    root = add_empty("PlaneRoot")

    mat_yellow = make_mat("BushYellow", (0.92, 0.64, 0.08), metallic=0.22, roughness=0.26)
    mat_navy = make_mat("BushNavy", (0.07, 0.15, 0.30), metallic=0.25, roughness=0.32)
    mat_carbon = make_mat("CockpitDark", (0.08, 0.09, 0.11), metallic=0.15, roughness=0.58)
    mat_metal = make_mat("Alloy", (0.58, 0.60, 0.64), metallic=0.88, roughness=0.24)
    mat_tire = make_mat("Rubber", (0.07, 0.07, 0.07), metallic=0.0, roughness=0.88)
    mat_prop = make_mat("PropBlade", (0.11, 0.12, 0.14), metallic=0.28, roughness=0.35)
    mat_screen = make_mat("PlaneScreenMat", (0.85, 0.88, 0.90), metallic=0.0, roughness=0.22, emission=(0.12, 0.20, 0.28), emission_strength=1.05)
    mat_nav_red = make_mat("PlaneNavRed", (1.0, 0.12, 0.10), roughness=0.2, emission=(1.0, 0.1, 0.1), emission_strength=2.2)
    mat_nav_green = make_mat("PlaneNavGreen", (0.10, 1.0, 0.32), roughness=0.2, emission=(0.1, 1.0, 0.3), emission_strength=2.2)
    mat_strobe = make_mat("PlaneStrobe", (1.0, 0.95, 0.90), roughness=0.15, emission=(1.0, 0.92, 0.85), emission_strength=3.5)

    # --- STREAMLINED LOFTED BUSH PLANE NOSE COWLING + AFT FUSELAGE (Open cockpit window bay!) ---
    add_lofted_shell(
        "NoseCowlingLoft",
        [
            (2.50, 0.20, 0.20, 0.20, -0.02),
            (2.22, 0.42, 0.34, 0.36, -0.02),
            (1.60, 0.50, 0.36, 0.42, -0.04),
            (0.96, 0.52, 0.34, 0.42, -0.06),
        ],
        mat_yellow,
        root,
        segs=20,
        super_exp=0.82,
    )
    add_lofted_shell(
        "AftFuselageLoft",
        [
            (-0.48, 0.52, 0.62, 0.40, 0.06),
            (-1.45, 0.44, 0.54, 0.36, 0.08),
            (-2.85, 0.30, 0.40, 0.28, 0.12),
            (-4.20, 0.18, 0.26, 0.20, 0.16),
            (-5.05, 0.10, 0.18, 0.15, 0.20),
        ],
        mat_yellow,
        root,
        segs=20,
        super_exp=0.78,
    )
    add_lofted_shell(
        "BellyCabinHull",
        [
            (0.98, 0.52, 0.04, 0.38, -0.10),
            (0.25, 0.54, 0.04, 0.38, -0.12),
            (-0.50, 0.52, 0.04, 0.36, -0.10),
        ],
        mat_navy,
        root,
        segs=18,
        super_exp=0.78,
    )

    add_box("CabinFloor", (1.02, 1.55, 0.08), (0, 0.22, -0.26), mat_carbon, root)

    # Twin turboprop exhaust stacks
    for sx in (-0.36, 0.36):
        add_cyl(f"Exhaust_{sx:.2f}", 0.045, 0.34, (sx, 1.65, -0.32), mat_metal, root, rot=(math.radians(72), 0, math.radians(sx * 45)), verts=10)

    # Cockpit pillars & seats
    add_cyl("PillarL", 0.024, 1.05, (-0.52, 0.88, 0.48), mat_carbon, root, rot=(math.radians(-38), 0, 0), verts=10)
    add_cyl("PillarR", 0.024, 1.05, (0.52, 0.88, 0.48), mat_carbon, root, rot=(math.radians(-38), 0, 0), verts=10)
    add_box("PilotSeat", (0.46, 0.44, 0.10), (0, -0.05, -0.18), mat_carbon, root)
    add_box("PilotBack", (0.44, 0.09, 0.64), (0, -0.27, 0.16), mat_carbon, root, rot=(math.radians(-10), 0, 0))

    # Dashboard & EFIS
    add_box("DashHood", (0.98, 0.32, 0.32), (0, 0.95, 0.18), mat_carbon, root, rot=(math.radians(-10), 0, 0))
    add_box("DashBezel", (0.82, 0.04, 0.28), (0.03, 0.78, 0.18), mat_metal, root, rot=(math.radians(-12), 0, 0))
    build_instrument_quad("InstrumentScreen", 0.76, 0.25, (0.03, 0.755, 0.18), math.radians(-12), mat_screen, root)

    # Visible 1P Stick, Throttle & Pedals
    stick_piv = add_empty("CockpitStick", (0, 0.36, -0.20), root)
    add_cyl("StickShaft", 0.015, 0.32, (0, 0.0, 0.16), mat_metal, stick_piv, verts=12)
    add_cyl("StickGrip", 0.021, 0.10, (0, 0.02, 0.33), mat_carbon, stick_piv, verts=12)

    throt_piv = add_empty("CockpitThrottle", (-0.41, 0.58, 0.04), root)
    add_cyl("ThrottleLever", 0.013, 0.16, (0, 0.02, 0.08), mat_metal, throt_piv, verts=10)
    add_cyl("ThrottleKnob", 0.024, 0.055, (0, 0.02, 0.16), mat_navy, throt_piv, rot=(0, math.radians(90), 0), verts=12)

    ped_l = add_empty("CockpitPedalL", (-0.18, 0.92, -0.16), root)
    add_box("PlanePedalL", (0.11, 0.04, 0.14), (0, 0, 0.06), mat_metal, ped_l, rot=(math.radians(-20), 0, 0))
    ped_r = add_empty("CockpitPedalR", (0.18, 0.92, -0.16), root)
    add_box("PlanePedalR", (0.11, 0.04, 0.14), (0, 0, 0.06), mat_metal, ped_r, rot=(math.radians(-20), 0, 0))

    # High Wing & Wing Struts
    add_box("WingCenter", (11.2, 1.52, 0.13), (0, 0.08, 0.78), mat_yellow, root)
    add_box("WingStripe", (11.22, 0.32, 0.135), (0, 0.46, 0.78), mat_navy, root)
    add_sphere("NavLightPort", 0.055, (-5.62, 0.08, 0.78), mat_nav_red, root, segs=10)
    add_sphere("NavLightStbd", 0.055, (5.62, 0.08, 0.78), mat_nav_green, root, segs=10)
    for sx in (-1, 1):
        add_cyl(f"Strut_{sx}", 0.030, 2.75, (sx * 1.95, 0.12, 0.16), mat_metal, root, rot=(0, math.radians(sx * 64), 0), verts=10)

    # Articulated Flight Surfaces
    ail_l = add_empty("AileronL", (-4.1, -0.68, 0.78), root)
    add_box("AileronLMesh", (2.6, 0.34, 0.05), (0, -0.15, 0), mat_navy, ail_l)
    ail_r = add_empty("AileronR", (4.1, -0.68, 0.78), root)
    add_box("AileronRMesh", (2.6, 0.34, 0.05), (0, -0.15, 0), mat_navy, ail_r)

    flap_l = add_empty("FlapL", (-1.75, -0.68, 0.78), root)
    add_box("FlapLMesh", (2.0, 0.38, 0.06), (0, -0.17, 0), mat_navy, flap_l)
    flap_r = add_empty("FlapR", (1.75, -0.68, 0.78), root)
    add_box("FlapRMesh", (2.0, 0.38, 0.06), (0, -0.17, 0), mat_navy, flap_r)

    # Empennage + StrobeBeacon
    add_box("HorizStab", (3.6, 0.75, 0.08), (0, -4.75, 0.25), mat_yellow, root)
    elev = add_empty("Elevator", (0, -5.12, 0.25), root)
    add_box("ElevatorMesh", (3.5, 0.38, 0.05), (0, -0.18, 0), mat_navy, elev)

    add_box("VertFin", (0.09, 1.05, 1.35), (0, -4.65, 0.85), mat_yellow, root, rot=(math.radians(14), 0, 0))
    add_sphere("StrobeBeacon", 0.065, (0, -4.85, 1.54), mat_strobe, root, segs=10)
    rud = add_empty("Rudder", (0, -5.18, 0.85), root)
    add_box("RudderMesh", (0.07, 0.45, 1.32), (0, -0.22, 0), mat_navy, rud)

    # Bush Tundra Landing Gear
    for sx in (-1.12, 1.12):
        add_cyl(f"GearLeg_{sx}", 0.045, 1.25, (sx * 0.72, 0.58, -0.78), mat_metal, root, rot=(0, math.radians(sx * -34), 0), verts=10)
        add_cyl(f"TundraTire_{sx}", 0.34, 0.28, (sx, 0.58, -1.01), mat_tire, root, rot=(0, math.radians(90), 0), verts=20)
        add_cyl(f"WheelHub_{sx}", 0.14, 0.30, (sx, 0.58, -1.01), mat_metal, root, rot=(0, math.radians(90), 0), verts=14)
    add_cyl("TailWheel", 0.14, 0.09, (0, -4.65, -0.64), mat_tire, root, rot=(0, math.radians(90), 0), verts=14)

    # 3-Blade Propeller
    prop_hub = add_empty("PropHub", (0, 2.55, -0.02), root)
    bpy.ops.mesh.primitive_cone_add(vertices=20, radius1=0.18, radius2=0.02, depth=0.38, location=(0, 0.14, 0), rotation=(math.radians(-90), 0, 0))
    spinner = bpy.context.active_object
    spinner.name = "SpinnerCone"
    spinner.data.materials.append(mat_metal)
    set_smooth(spinner)
    spinner.parent = prop_hub

    for i in range(3):
        ang = (i * 2.0 * math.pi) / 3.0
        p_arm = add_empty(f"PropArm_{i}", (0, 0.05, 0), prop_hub)
        p_arm.rotation_euler = (0, ang, 0)
        add_box(f"PropBlade_{i}", (0.14, 0.025, 0.96), (0, 0, 0.52), mat_prop, p_arm)

    out_path = os.path.join(OUT_DIR, "plane_bush.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print("EXPORTED:", out_path)


if __name__ == "__main__":
    build_helicopter()
    build_airplane()
