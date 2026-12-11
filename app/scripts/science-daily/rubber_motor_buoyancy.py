"""橡胶滞后、有刷直流电机和铝箔排水的定性机制图。"""

import math

from convection import BLUE, CORAL, GOLD, INK, MUTED, PAPER, TEAL, mix
import optics_thermostat as layout

MODES = {
    "rubberHysteresis": ("rubber-band", "rubber-predict", "rubber-loop",
                        "rubber-work", "rubber-limits", "rubber-recap"),
    "dcMotor": ("motor-device", "motor-predict", "motor-force",
                "motor-switch", "motor-limits", "motor-recap"),
    "foilBuoyancy": ("foil-boat", "foil-predict", "foil-displace",
                     "foil-compare", "foil-flood", "foil-recap"),
}


def polygon(p, points, color):
    p.d.polygon([p.box(point) for point in points], fill=color)


def rubber_band(p, y, stretch, warm=0):
    left, right = 260 - 140*stretch, 460 + 140*stretch
    band_color = mix(GOLD, CORAL, warm)
    p.rr((left, y-46, right, y+46), None, r=46, outline=INK, width=17)
    p.rr((left+3, y-43, right-3, y+43), None, r=43, outline=band_color, width=11)
    for x, sign in ((left, -1), (right, 1)):
        p.rr((x-24, y-29, x+24, y+29), "#D5A987", r=17, outline=INK, width=3)
        if stretch > .12:
            p.arrow((x+sign*30, y), (x+sign*77, y), CORAL, 4)


def rubber_forces(x):
    # 两条曲线端点共用，面积差表示一圈净输入功。纵轴无观测数值。
    mid = 28*x + 122*x**2
    spread = 32*math.sin(math.pi*x)
    return mid+spread, max(0, mid-spread)


def rubber_loop(p, t):
    phase = (t*.34) % 2
    x = phase if phase <= 1 else 2-phase
    rubber_band(p, 466, x, .25)
    p.text((360, 570), "拉开与放回走两条路", 29, INK, "mm")
    origin = 160, 958

    def plot(fraction, force):
        return origin[0]+fraction*435, origin[1]-force*1.85

    loads, returns = zip(*(rubber_forces(i/80) for i in range(81)))
    upper = [plot(i/80, f) for i, f in enumerate(loads)]
    lower = [plot(i/80, f) for i, f in enumerate(returns)]
    polygon(p, upper+lower[::-1], "#EBD3A6")
    p.arrow(origin, (635, origin[1]), INK, 4)
    p.arrow(origin, (origin[0], 638), INK, 4)
    p.line(upper, CORAL, 6)
    p.line(lower, TEAL, 6)
    p.arrow(upper[40], upper[49], CORAL, 6)
    p.arrow(lower[61], lower[52], TEAL, 6)
    dot_x, dot_y = plot(x, rubber_forces(x)[phase > 1])
    p.ellipse((dot_x-8, dot_y-8, dot_x+8, dot_y+8), INK)
    p.text((155, 608), "拉力", 26, INK, "mm")
    p.text((623, 998), "伸长", 26, INK, "mm")
    p.text((352, 758), "拉伸", 25, CORAL, "mm")
    p.text((521, 892), "回缩", 25, TEAL, "mm")
    p.text((343, 1002), "两线之间：一次循环耗散的能量", 23, INK, "mm")


def rubber_work(p, t):
    p.text((360, 422), "同一次拉伸与回缩", 32, INK, "mm")
    p.text((360, 480), "示意长度代表能量", 24, MUTED, "mm")
    left, right, returned = 95, 625, 472
    p.text((left, 555), "手拉开 · 输入", 30, INK)
    p.rr((left, 609, right, 676), CORAL, r=17)
    p.text((left, 733), "橡皮筋回缩 · 能量去向", 30, INK)
    p.rr((left, 784, returned, 851), TEAL, r=11)
    p.rr((returned+6, 784, right, 851), GOLD, r=11)
    p.text(((left+returned)/2, 817), "回到手上", 28, PAPER, "mm")
    p.text(((returned+right)/2, 817), "耗散", 27, INK, "mm")
    p.arrow((550, 865), (550, 913+8*math.sin(t*3)), CORAL, 5)
    p.text((550, 964), "橡胶内能", 27, INK, "mm")


def rubber_diagram(p, t, mode):
    if mode == "rubber-loop":
        rubber_loop(p, t)
    elif mode == "rubber-work":
        rubber_work(p, t)
    elif mode == "rubber-limits":
        rubber_band(p, 565, .65, .7)
        rubber_band(p, 819, .05, .15)
        p.text((360, 422), "快速拉开时 · 也可当下升温", 27, INK, "mm")
        p.text((360, 707), "松开时 · 也可能暂时降温", 27, INK, "mm")
        p.text((360, 974), "反复循环的累积升温，另看耗散与散热", 25, TEAL, "mm")
    elif mode == "rubber-predict":
        rubber_band(p, 522, .73)
        rubber_band(p, 782, .06)
        p.text((360, 616), "手拉长时输入能量", 28, INK, "mm")
        p.arrow((360, 672), (360, 707), TEAL, 5)
        p.text((360, 875), "回到原长度，能量也全回来吗？", 28, TEAL, "mm")
    else:
        stretch = .5-.42*math.cos(t*2.1)
        rubber_band(p, 659, stretch, .65 if mode == "rubber-recap" else .12)
        note = {
            "rubber-band": "两手一拉一放，同一根橡皮筋",
            "rubber-predict": "一次拉长和放回，能量都回来了？",
            "rubber-recap": "每一圈都有耗散，积得比散得快就升温",
        }[mode]
        p.text((360, 886), note, 28, TEAL, "mm")
        if mode == "rubber-recap":
            for y, direction in ((577, -1), (741, 1)):
                p.arrow((360, y), (360, y+direction*(45+8*math.sin(t*3))), CORAL, 4)
            p.text((460, 526), "同时向外散热", 25, MUTED, "mm")


def motor_body(p, t, y=693):
    p.rr((134, y-128, 506, y+128), "#A5BAB3", r=48, outline=INK, width=5)
    for dy in range(-65, 66, 32):
        p.line([(172, y+dy), (345, y+dy)], "#6C9189", 6)
    p.ellipse((414, y-126, 613, y+126), "#D9DED0", outline=INK, width=5)
    p.ellipse((480, y-51, 575, y+51), "#89AAA5", outline=INK, width=4)
    p.rr((519, y-15, 658, y+15), "#BAC9B8", r=12, outline=INK, width=3)
    for sign, color in ((-1, CORAL), (1, INK)):
        dy = sign*76
        p.line([(145, y+dy), (95, y+dy), (66, y+dy+sign*40)], color, 7)
    spoke = (527+36*math.sin(t*4), y+37*math.cos(t*4))
    p.line([(527, y), spoke], TEAL, 6)
    p.text((360, y+191), "两根电线进来，轴在转", 31, TEAL, "mm")


def motor_cross_section(p, center, angle, reverse, scale=1, labels=True):
    cx, cy = center

    def at(x, y):
        return cx+x*scale, cy+y*scale

    for x, name, color in ((-252, "N", CORAL), (252, "S", TEAL)):
        p.rr((*at(x-47, -118), *at(x+47, 118)), color, r=17)
        p.text(at(x, 0), name, 32, PAPER, "mm")
    for offset in (-117, 108):
        p.arrow(at(-185, offset), at(188, offset), BLUE, 4)
    # 轴向看线圈：电流垂直于画面，N→S 向右，叉积给出竖直受力。
    dx, dy = 145*math.cos(angle), -145*math.sin(angle)
    p.line([at(-dx, -dy), at(dx, dy)], "#A89465", 9)
    p.ellipse((*at(-10, -10), *at(10, 10)), INK)
    for side in (-1, 1):
        x, y = side*dx, side*dy
        outward = (side > 0) != reverse
        radius = 23 if labels else 19
        conductor_color = "#816A36" if side < 0 else TEAL
        p.ellipse((*at(x-radius, y-radius), *at(x+radius, y+radius)), PAPER,
                  outline=conductor_color, width=4)
        if outward:
            p.ellipse((*at(x-5, y-5), *at(x+5, y+5)), INK)
        else:
            p.line([at(x-7, y-7), at(x+7, y+7)], INK, 3)
            p.line([at(x+7, y-7), at(x-7, y+7)], INK, 3)
        direction = -1 if outward else 1
        p.arrow(at(x, y+direction*(radius+3)), at(x, y+direction*86), CORAL, 5)
    if labels:
        p.text(at(0, -183), "沿转轴看截面", 28, INK, "mm")
        p.text(at(0, 185), "圆点出画面 · 十字入画面", 25, INK, "mm")
        p.text(at(0, 229), "蓝箭头是磁场，橙箭头是受力", 25, INK, "mm")


def rotation_arrow(p, cx, cy, clockwise=False):
    start, end = (math.pi*.18, math.pi*1.58)
    arc = [(cx + 28*math.cos(start+(end-start)*i/24),
            cy + 28*math.sin(start+(end-start)*i/24)) for i in range(25)]
    if not clockwise:
        arc.reverse()
    p.line(arc, TEAL, 4)
    p.arrow(arc[-4], arc[-1], TEAL, 4)


def motor_turn(p, t, mode):
    if mode == "motor-switch":
        p.text((360, 382), "通过竖直位置前后", 30, INK, "mm")
        motor_cross_section(p, (182, 554), math.pi*.27, False, .48, False)
        motor_cross_section(p, (538, 554), math.pi*.73, True, .48, False)
        rotation_arrow(p, 182, 644)
        rotation_arrow(p, 538, 644)
        p.text((182, 705), "换向前", 29, INK, "mm")
        p.text((538, 705), "换向后", 29, INK, "mm")
        p.arrow((310, 746), (410, 746), TEAL, 7)
        p.text((360, 822), "换向器调换线圈电流", 31, INK, "mm")
        p.text((360, 886), "两侧受力对调，转动趋势保持同向", 27, TEAL, "mm")
        p.text((360, 945), "圆点、十字表示相反的电流方向", 23, MUTED, "mm")
        return
    if mode == "motor-limits":
        p.text((360, 390), "两次位置、磁场相同", 30, INK, "mm")
        for cx, reverse, label in ((182, False, "原电流方向"), (538, True, "反转电流后")):
            motor_cross_section(p, (cx, 585), .15, reverse, .48, False)
            rotation_arrow(p, cx, 735, clockwise=reverse)
            p.text((cx, 820), label, 29, INK, "mm")
        p.text((360, 947), "改变电流方向，也改变转矩方向", 27, TEAL, "mm")
        return
    angle = t*.9 if mode == "motor-recap" else .15
    reverse = mode == "motor-recap" and math.cos(angle) < 0
    motor_cross_section(p, (360, 672), angle, reverse)
    note = {
        "motor-predict": "如果两边受力相反，线圈会怎样？",
        "motor-force": "两边一上一下，绕中间的轴转",
        "motor-recap": "电流受力 → 转轴转动 → 线圈换向",
    }[mode]
    p.text((360, 985), note, 28, TEAL, "mm")


def motor_diagram(p, t, mode):
    if mode == "motor-device":
        motor_body(p, t)
    else:
        motor_turn(p, t, mode)


WATER = "#B0D7CE"
ALUMINUM = "#C1CECA"


def foil_shape(p, cx, y, width, height, boat, show_displacement=False, surface=None, flooded=False):
    if boat:
        hull = [(cx-width/2, y-height), (cx-width*.30, y),
                (cx+width*.30, y), (cx+width/2, y-height)]
        if not flooded:
            polygon(p, hull, PAPER)
        if show_displacement and surface is not None:
            portion = (y-surface)/height
            top_half = width*(.30 + .20*portion)
            polygon(p, [(cx-top_half, surface), hull[1], hull[2], (cx+top_half, surface)], "#EBD3A6")
        p.line(hull, INK, 10)
        p.line(hull, ALUMINUM, 5)
        p.ellipse((cx-width/2-3, y-height-4, cx-width/2+8, y-height+5), INK)
        p.ellipse((cx+width/2-8, y-height-4, cx+width/2+3, y-height+5), INK)
        return
    r = width/2
    hull = [(cx+math.cos(i*math.tau/15)*r*(.87+(.11 if i%2 else 0)),
             y+math.sin(i*math.tau/15)*r*.91) for i in range(15)]
    polygon(p, hull, ALUMINUM)
    p.line(hull+[hull[0]], INK, 4)
    p.line([(cx-r*.67, y-r*.27), (cx+r*.05, y-r*.39),
            (cx+r*.27, y+r*.38), (cx+r*.64, y+r*.14)], "#748D89", 4)
    p.line([(cx-r*.49, y+r*.39), (cx+r*.04, y+r*.22),
            (cx+r*.21, y-r*.60)], "#748D89", 4)


def foil_tank(p, t, mode):
    show_force = mode == "foil-compare"
    flood = mode == "foil-flood"
    settled = mode in ("foil-displace", "foil-compare", "foil-recap", "foil-flood")
    surface = 667
    p.rr((66, surface, 654, 915), WATER, r=15)
    p.line([(66, surface), (654, surface)], BLUE, 5)
    p.line([(66, 544), (66, 915), (654, 915), (654, 544)], "#597E77", 4)
    boat_bottom = surface+60+4*math.sin(t*3)
    if flood:
        boat_bottom = surface+145+4*math.sin(t*3)
    ball_y = 812 if settled else 621+165*min(t/2.2, 1)
    foil_shape(p, 214, ball_y, 91, 85, False)
    foil_shape(p, 484, boat_bottom, 242, 137, True,
               mode == "foil-displace", surface, flooded=flood)
    p.text((214, 475), "压紧的铝箔团", 30, INK, "mm")
    p.text((484, 475), "同质量的铝箔船", 29, INK, "mm")
    if mode == "foil-displace":
        p.arrow((532, 803), (504, 727), TEAL, 5)
        p.text((511, 850), "黄色是排水截面", 25, INK, "mm")
    if show_force:
        for x, y, buoyant in ((214, ball_y, 31), (484, boat_bottom-26, 71)):
            p.arrow((x-41, y-5), (x-41, y-5-buoyant), TEAL, 6)
            p.arrow((x+41, y-5), (x+41, y+66), CORAL, 6)
        p.text((360, 958), "上箭头：浮力     下箭头：重力", 27, INK, "mm")
        p.text((360, 1006), "铝箔团浮力较小，漂浮的船两力平衡", 23, TEAL, "mm")
    elif flood:
        p.arrow((581, 619), (553, 705), BLUE, 6)
        p.text((360, 978), "水越过船沿，进入船舱", 29, TEAL, "mm")
    else:
        p.text((360, 979), {
            "foil-boat": "一份材料，两种形状",
            "foil-predict": "哪一个能排开更多水？",
            "foil-displace": "船舱里仍有空气，把水挡在外面",
            "foil-recap": "只要排开的水与船等重，就能浮住",
        }[mode], 27, TEAL, "mm")


DRAW = {"rubberHysteresis": rubber_diagram, "dcMotor": motor_diagram, "foilBuoyancy": foil_tank}


def render_frame(topic, scene, local, duration, episode, scale=1):
    return layout.render_frame(topic, scene, local, duration, episode, scale, draw=DRAW, modes=MODES)


def cover(topic, episode, scale=1):
    return layout.cover(topic, episode, scale, draw=DRAW, modes=MODES, split_at_comma=True)
