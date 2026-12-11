"""扭曲向列液晶、耳塞密合和尺子重心的定性图解。"""

import math

from convection import BLUE, CORAL, GOLD, INK, MUTED, PAPER, TEAL, ease, mix
import optics_thermostat as layout

MODES = {
    "lcdPixel": ["pixel-display", "pixel-stack", "pixel-twist", "pixel-compare", "pixel-limits", "pixel-recap"],
    "earIsolation": ["earbud-fit", "earbud-gap", "earbud-seal", "earbud-compare", "earbud-limits", "earbud-recap"],
    "massBalance": ["ruler-tip", "ruler-predict", "ruler-torque", "ruler-compare", "ruler-limits", "ruler-recap"],
}


def light_axis(p, x, y, angle, radius=25, color=GOLD):
    dx, dy = radius * math.cos(angle), radius * math.sin(angle)
    p.line([(x-dx, y-dy), (x+dx, y+dy)], color, 5)


def transverse_axis(p, x, y, angle, color, radius=21):
    p.ellipse((x-radius, y-radius, x+radius, y+radius), PAPER, outline=color, width=2)
    light_axis(p, x, y, angle, radius-6, color)


def lcd_path(p, y, voltage=None, detailed=False, time=0):
    end = 640 if voltage is False else 516
    p.rr((60, y-44, 660, y+61), "#D9E4DC", r=20)
    p.rr((231, y-43, 461, y+60), "#C7E0DC", r=8)
    for x in (172, 526):
        p.line([(x, y-44), (x, y+61)], TEAL, 12)
    p.arrow((80, y+34), (end, y+34), GOLD)
    for index in range(4):
        x = 88 + (time*80+index*110) % (end-88)
        p.ellipse((x-4, y+30, x+4, y+38), "#FFF2BE")

    # 圆窗是沿光路看去的独立横截面，下面的箭头才是侧视传播方向。
    p.text((347, y-61), "圆内为迎着光看的横截面", 22, INK, "mm")
    transverse_axis(p, 172, y-13, 0, INK, 23)
    transverse_axis(p, 526, y-13, math.pi/2, INK, 23)
    if voltage is not None:
        for index in range(4):
            angle = 0 if voltage else index * math.pi / 6
            transverse_axis(p, 260+56*index, y-13, angle, TEAL)
        p.ellipse((601, y-34, 641, y+6), GOLD if voltage is False else INK)
        if voltage:
            p.line([(514, y+22), (538, y+46)], CORAL, 5)
            p.line([(514, y+46), (538, y+22)], CORAL, 5)
    if detailed:
        for x, label in [(101, "背光"), (174, "第一片"), (347, "液晶层"), (526, "第二片"), (625, "出光")]:
            p.text((x, y+88), label, 24, INK, "mm")


def pixel_diagram(p, t, mode):
    if mode in ("pixel-display", "pixel-recap"):
        p.rr((113, 431, 607, 872), INK, r=40)
        p.rr((145, 467, 575, 805), "#223F48", r=16)
        for row in range(4):
            for col in range(6):
                x, y = 174+63*col, 496+74*row
                active = (row + col) % 3 != 0
                light = mix("#30484C", GOLD, .75+.2*math.sin(2.1*t+col/6)) if active else "#30484C"
                p.rr((x, y, x+53, y+62), light, r=8)
        p.text((360, 954), "液晶层调节背光能通过多少", 30, INK, "mm")
        return
    if mode in ("pixel-stack", "pixel-limits"):
        p.text((360, 454), "把一个像素的光路拉开看", 30, INK, "mm")
        lcd_path(p, 635, detailed=True, time=t)
        p.text((360, 851), "两片偏光片的透光轴互相垂直", 28, INK, "mm")
        p.text((360, 928), "这种排布只对应这类液晶结构" if mode == "pixel-limits" else "中间液晶怎么改变通过的光？", 27, TEAL, "mm")
        return
    if mode == "pixel-twist":
        p.text((360, 446), "以常白型扭曲向列液晶为例", 29, INK, "mm")
        lcd_path(p, 625, False, detailed=True, time=t)
        p.text((352, 520), "液晶层内，偏振方向沿路转动", 28, TEAL, "mm")
        p.text((360, 857), "转过约 90°，对上第二片的透光轴", 26, INK, "mm")
        p.text((360, 927), "金箭头是侧视光路，圆内显示偏振方向", 25, MUTED, "mm")
        return
    for y, voltage, title in [(547, False, "低电压 · 转过偏振方向 · 亮"), (805, True, "较高电压 · 转动变小 · 暗")]:
        p.text((360, y-98), title, 28, INK, "mm")
        lcd_path(p, y, voltage, detailed=True, time=t)
    p.text((360, 982), "固定两片透光轴，只改变液晶层的电压", 24, MUTED, "mm")


def earbud(p, x, y, cross_section=False):
    height = 29 if cross_section else 50
    p.rr((x-123, y-height, x+9, y+height), INK, r=29)
    p.rr((x-105, y+20, x-65, y+109), INK, r=14)
    p.rr((x-19, y-20, x+44, y+20), "#547777", r=13)


def ear_path(p, y, sealed, t, label):
    p.text((360, y-121), label, 28, INK, "mm")
    p.rr((206, y-88, 647, y-43), "#E7B99E", r=20)
    p.rr((206, y+43, 647, y+88), "#E7B99E", r=20)
    earbud(p, 298, y, cross_section=True)
    radius = 44 if sealed else 27
    p.ellipse((315, y-radius, 369, y+radius), TEAL)
    p.line([(625, y-40), (611, y+42)], CORAL, 8)
    p.text((624, y+115), "鼓膜", 22, INK, "mm")
    for index in range(3):
        x = 73 + ((t*84 + index*33) % 100)
        for band in (-1, 1):
            p.line([(x-12, y+band*17), (x+1, y+band*34), (x-8, y+band*48)], BLUE, 4)
    if not sealed:
        p.arrow((188, y-36), (303, y-36), BLUE, 4)
        p.arrow((309, y-36), (390, y-36), BLUE, 4)
        p.arrow((396, y-36), (586, y-5), BLUE, 4)
    for index in range(3):
        x = 439 + ((t*77+index*43) % 139)
        length = 7 if sealed else 17
        color = "#83ABB0" if sealed else BLUE
        p.line([(x, y-length), (x+8, y), (x, y+length)], color, 4)


def isolation_diagram(p, t, mode):
    if mode in ("earbud-fit", "earbud-recap"):
        # 先给可辨认的耳机外形，再用剖面镜讲密合。
        for x, y in [(254, 570), (474, 738)]:
            p.ellipse((x-161, y-130, x+104, y+151), "#DBE4D8")
            earbud(p, x, y)
            p.ellipse((x+9, y-37, x+71, y+37), TEAL)
            p.ellipse((x+44, y-11, x+67, y+11), INK)
        p.text((360, 938), "耳塞的贴合本身就能隔掉一部分声音", 27, INK, "mm")
        return
    if mode == "earbud-compare":
        ear_path(p, 510, False, t, "有缝 · 周边留着空气通道")
        ear_path(p, 820, True, t, "贴合 · 周边通道被堵住")
    else:
        sealed = mode in ("earbud-seal", "earbud-limits")
        ear_path(p, 653, sealed, t, "耳道剖面 · " + ("耳塞贴合" if sealed else "耳塞边缘有缝"))
        p.text((360, 846), "蓝线示意传入的外界声" if sealed else "外界声可沿耳塞周围的缝隙传入", 27, INK, "mm")
    if mode == "earbud-limits":
        p.text((360, 906), "贴合后，仍有少量声音传入", 27, TEAL, "mm")
    p.text((360, 989), "波纹只表示定性变化，贴合仍会听到声音", 24, MUTED, "mm")


MASSES = (1, 1, 3)  # 等间距位置 -1、0、1，含均匀尺子的质量。


def balance_state(pivot):
    moments = tuple(mass * (x-pivot) for x, mass in zip((-1, 0, 1), MASSES))
    return moments, sum(moments)


BALANCE_POINT = (MASSES[2]-MASSES[0]) / sum(MASSES)


def ruler(p, y, pivot, t, forces=False, animate=False):
    _, net = balance_state(pivot)
    angle = .22 * ease(t/2) * net/2 if animate else 0
    pivot_x = 360 + 210*pivot

    def point(x, dy=0):
        delta = (x-pivot)*210
        return (pivot_x+math.cos(angle)*delta-math.sin(angle)*dy,
                y+math.sin(angle)*delta+math.cos(angle)*dy)

    p.line([point(-1.28), point(1.28)], TEAL, 19)
    for index in range(23):
        x = (index-11)*.11
        p.line([point(x, -7), point(x, -2 if index % 5 else 2)], PAPER, 2)
    p.line([(pivot_x-42, y+70), (pivot_x, y+11), (pivot_x+42, y+70), (pivot_x-42, y+70)], INK, 6)
    for x, mass in [(-1, MASSES[0]), (1, MASSES[2])]:
        px, py = point(x, -12)
        for i in range(mass):
            p.rr((px-22, py-28*(i+1), px+22, py-28*i), GOLD, r=5, outline=INK, width=2)
    if forces:
        for x, mass in zip((-1, 0, 1), MASSES):
            px, py = point(x, 6)
            p.arrow((px, py), (px, py+28+mass*11), CORAL, 5)
            if x != pivot:
                p.line([(px, y+99), (pivot_x, y+99)], GOLD, 4)
                p.line([(px, y+91), (px, y+108)], GOLD, 4)
        p.line([(pivot_x, y+91), (pivot_x, y+108)], GOLD, 4)


def balance_diagram(p, t, mode):
    if mode == "ruler-compare":
        p.text((360, 425), "支点在正中 · 右侧下沉", 29, INK, "mm")
        ruler(p, 572, 0, t, animate=True)
        p.text((360, 727), "支点靠重的一侧 · 横着平衡", 28, INK, "mm")
        ruler(p, 880, BALANCE_POINT, t)
        p.text((360, 1004), "重的一侧变近，轻的一侧变远", 25, MUTED, "mm")
        return
    ruler(p, 668, BALANCE_POINT if mode in ("ruler-recap", "ruler-limits") else 0, t,
          forces=mode in ("ruler-torque", "ruler-limits"), animate=mode == "ruler-tip")
    messages = {
        "ruler-tip": ("在尺子两头放上不同重量", "正中的支点没能把尺子托平"),
        "ruler-predict": ("同一把尺，只移动支点", "支点需要往轻的一头还是重的一头挪？"),
        "ruler-torque": ("中间短箭头是尺子自己的重力", "两侧距离相等，右边更重，转动力矩更大"),
        "ruler-limits": ("支点挪开后，尺子重力也有力臂", "尺子自己的重力也要计入左侧力矩"),
        "ruler-recap": ("尺子和两头砝码一起算重心", "支点托在组合重心下方，两个方向力矩抵消"),
    }
    header, footer = messages[mode]
    p.text((360, 429), header, 28, INK, "mm")
    p.text((360, 907), footer, 24, TEAL, "mm")


DRAW = {"lcdPixel": pixel_diagram, "earIsolation": isolation_diagram, "massBalance": balance_diagram}


def render_frame(topic, scene, local, duration, episode, scale=1):
    return layout.render_frame(topic, scene, local, duration, episode, scale, draw=DRAW, modes=MODES)


def cover(topic, episode, scale=1):
    return layout.cover(topic, episode, scale, draw=DRAW, modes=MODES,
                        split_at_comma=True)
