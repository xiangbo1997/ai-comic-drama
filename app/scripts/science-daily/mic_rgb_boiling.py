"""双麦差分、背光滤色和恒压汽化的定性机制图。"""

import math

from convection import BLUE, CORAL, GOLD, INK, MUTED, PAPER, TEAL, mix
import optics_thermostat as layout

MODES = {
    "dualMic": ["mic-device", "mic-predict", "mic-paths", "mic-subtract", "mic-limits", "mic-recap"],
    "lcdColor": ["rgb-display", "rgb-pixel", "rgb-filter", "rgb-mix", "rgb-limits", "rgb-recap"],
    "openBoiling": ["boil-pot", "boil-predict", "boil-phase", "boil-compare", "boil-limits", "boil-recap"],
}


def mic_body(p, y):
    p.rr((113, y-75, 608, y+75), "#D1DDD4", r=65, outline=INK, width=5)
    p.rr((137, y-54, 583, y+54), "#A6C2BB", r=47)
    for x, name in [(218, "A"), (502, "B")]:
        p.ellipse((x-20, y-20, x+20, y+20), INK)
        p.text((x, y+88), name, 29, INK, "mm")


def mouth(p, x, y):
    p.ellipse((x-41, y-36, x+1, y+13), "#E7B69B", outline=INK, width=3)
    p.line([(x-14, y-24), (x+6, y-9), (x-10, y-2), (x+8, y+6)], INK, 4)
    p.text((x+57, y-17), "嘴边人声", 25, INK, "mm")


def mic_paths(p, t):
    far = (360, 489)
    near = (218, 692)
    for source, color in [(far, BLUE), (near, CORAL)]:
        for port_x in (218, 502):
            end = (port_x, 840)
            p.arrow(source, end, color, 3)
            fraction = (t*.6) % 1
            x, y = [a + (b-a)*fraction for a, b in zip(source, end)]
            p.ellipse((x-6, y-6, x+6, y+6), color)
    p.ellipse((340, 469, 380, 509), BLUE)
    p.text((360, 435), "较远且居中的噪声", 28, INK, "mm")
    mouth(p, near[0], near[1])
    for x, name in [(218, "拾音口 A"), (502, "拾音口 B")]:
        p.ellipse((x-17, 824, x+17, 858), INK)
        p.text((x, 900), name, 26, INK, "mm")
    p.text((360, 975), "蓝线等长 · 橙线一短一长", 28, TEAL, "mm")


def mic_signals(p, t):
    # 远处共模用同幅同相。近源较短声程用较大振幅和稍早相位。
    for x, amplitudes, color, label in [
        (58, (16, 16), BLUE, "远处居中声"),
        (374, (22, 8), CORAL, "嘴边偏近声"),
    ]:
        p.rr((x-10, 425, x+300, 957), "#E3EBE3", r=25)
        p.text((x+143, 470), label, 29, INK, "mm")
        for row, (name, y) in enumerate([("A", 565), ("B", 699), ("A - B", 854)]):
            p.text((x+22, y-39), name, 25, INK, "lm")
            p.line([(x+18, y), (x+274, y)], "#A9C0B8", 2)
            points = []
            for dx in range(18, 276, 2):
                angle = dx / 13 - t * 2.5
                a = amplitudes[0] * math.sin(angle)
                b = amplitudes[1] * math.sin(angle - (.32 if color == CORAL else 0))
                points.append((x+dx, y - (a, b, a-b)[row]))
            p.line(points, color, 5)
    p.text((360, 1000), "同一时间轴 · 波高表示信号强弱", 25, MUTED, "mm")


def mic_direction(p, t):
    for index, (x, label) in enumerate([(190, "正中来声"), (530, "侧面来声")]):
        p.rr((x-147, 420, x+147, 977), "#E3EBE3", r=24)
        p.text((x, 464), label, 29, INK, "mm")
        source = (x-109 if index else x, 553)
        p.ellipse((source[0]-12, 541, source[0]+12, 565), BLUE)
        for shift, port in [(-72, "A"), (72, "B")]:
            end = (x+shift, 707)
            p.arrow(source, end, BLUE, 4)
            delay = math.dist(source, end)/180
            f = (t/delay) % 1
            px, py = [a+(b-a)*f for a, b in zip(source, end)]
            p.ellipse((px-6, py-6, px+6, py+6), TEAL)
            p.ellipse((end[0]-10, 697, end[0]+10, 717), INK)
            p.text((end[0], 744), port, 22, INK, "mm")
        p.text((x, 805), "相减后", 23, INK, "mm")
        points = [(x-92+i, 852-(12*math.sin(i/12-t*2.5) if index else 0))
                  for i in range(0, 185, 2)]
        p.line(points, BLUE, 5)
        p.text((x, 925), "有声程差，留残余" if index else "同样长，理想抵消", 22, TEAL, "mm")


def mic_recap(p, t):
    mic_body(p, 596)
    mouth(p, 218, 410)
    p.arrow((218, 446), (218, 515), CORAL)
    p.arrow((218, 720), (310, 795), INK, 4)
    p.arrow((502, 720), (410, 795), INK, 4)
    p.rr((284, 802, 436, 865), INK, r=18)
    p.text((360, 834), "A - B", 29, PAPER, "mm")
    p.arrow((360, 870), (360, 905), TEAL, 4)
    p.line([(167+i, 943-17*math.sin(i/14-t*2.5)) for i in range(0, 387, 2)], CORAL, 5)
    p.text((360, 1002), "相似的背景声减弱，留下人声差值", 26, TEAL, "mm")


def mic_diagram(p, t, mode):
    if mode == "mic-paths":
        mic_paths(p, t)
        return
    if mode == "mic-subtract":
        mic_signals(p, t)
        return
    if mode == "mic-limits":
        mic_direction(p, t)
        return
    if mode == "mic-recap":
        mic_recap(p, t)
        return
    mic_body(p, 660)
    mouth(p, 218, 464)
    p.arrow((218, 498), (218, 575), CORAL)
    note = {
        "mic-device": "两处拾音，嘴靠近其中一处",
        "mic-predict": "两个小孔，会收到一样大的声音吗？",
    }
    p.text((360, 911), note[mode], 28, TEAL, "mm")


RGB = ("#FF5664", "#51DC89", "#568AFF")
RGB_LABELS = ("红", "绿", "蓝")


def rgb_screen(p):
    p.rr((78, 442, 642, 823), INK, r=29)
    p.rr((102, 466, 618, 786), "#28464B", r=16)
    for row in range(5):
        for col in range(7):
            x, y = 116+71*col, 479+58*row
            for i, color in enumerate(RGB):
                gain = 1 if (col+row+i*2) % 4 < 2 else .22
                p.rr((x+i*20, y, x+i*20+17, y+45), mix(INK, color, gain), r=4)
    p.rr((318, 642, 387, 705), None, r=9, outline=PAPER, width=4)
    p.line([(360, 823), (360, 874)], INK, 16)
    p.line([(278, 877), (442, 877)], INK, 13)
    p.text((360, 962), "白背光彩色液晶屏", 28, TEAL, "mm")


def rgb_filter(p, t):
    p.text((111, 454), "白背光", 25, INK, "mm")
    p.text((355, 454), "滤色片", 25, INK, "mm")
    p.text((590, 454), "出光", 25, INK, "mm")
    for i, (color, label) in enumerate(zip(RGB, RGB_LABELS)):
        y = 550+i*143
        p.rr((65, y-50, 655, y+51), "#234348", r=23)
        p.arrow((102, y), (328, y), "#FFF4D3", 11)
        p.rr((333, y-36, 379, y+36), color, r=8)
        p.arrow((386, y), (579, y), color, 11)
        for a, length, tint in [(102, 216, "#FFFFFF"), (387, 191, color)]:
            x = a + (t*108) % length
            p.ellipse((x-6, y-6, x+6, y+6), tint)
        p.text((618, y), label, 29, PAPER, "mm")
    p.text((360, 958), "三路入光相同，滤过后颜色不同", 27, MUTED, "mm")


def rgb_diagram(p, t, mode):
    if mode in ("rgb-display", "rgb-recap"):
        rgb_screen(p)
    elif mode == "rgb-filter":
        rgb_filter(p, t)
    else:
        mix_view = mode == "rgb-mix"
        p.text((360, 430), "近看同一像素的三条子像素", 29, INK, "mm")
        for i, (color, label) in enumerate(zip(RGB, RGB_LABELS)):
            x = 137+i*155
            dim = mix_view and i == 2
            p.rr((x, 500, x+133, 707), mix(INK, color, .12) if dim else color, r=19)
            p.text((x+66, 753), (label+"暗" if dim else label+"亮") if mix_view else label, 30, INK, "mm")
        if mix_view:
            p.arrow((360, 789), (360, 833), TEAL)
            p.ellipse((310, 842, 410, 942), "#F2D95B", outline=INK, width=3)
            p.text((360, 983), "离远看 · 红绿合成黄色", 29, TEAL, "mm")
        else:
            note = "适用带白背光和彩色滤光片的液晶" if mode == "rgb-limits" else "猜猜它们共用的背光是什么颜色？"
            p.text((360, 883), note, 27, TEAL, "mm")


def open_pot(p, x, y, scale, heat, t):
    def box(x1, y1, x2, y2):
        return x+x1*scale, y+y1*scale, x+x2*scale, y+y2*scale

    p.rr(box(-236, -66, -170, -25), "#8AA6A0", r=12)
    p.rr(box(170, -66, 236, -25), "#8AA6A0", r=12)
    p.rr(box(-185, -79, 185, 139), INK, r=20)
    p.rr(box(-172, -79, 172, 124), "#B1CBBD", r=16)
    p.rr(box(-169, -46, 169, 117), "#59A8B6", r=15)
    wave = [(x+i*scale, y+(-46+heat*math.sin(i/17-t*5))*scale) for i in range(-167, 168, 3)]
    p.line(wave, "#BFEBDA", 4)
    for i in range(heat*3):
        phase = (t*(.55+heat*.15)+i*.37) % 1
        dx = -139 + (i*83) % 278
        level = 106-145*phase
        radius = (4+6*phase)*scale
        cx, cy = x+dx*scale, y+level*scale
        p.ellipse((cx-radius, cy-radius, cx+radius, cy+radius), None, outline="#D5F4EB", width=2)
    for i in range(heat):
        dx = (i-(heat-1)/2)*32
        p.arrow((x+dx*scale, y+194*scale), (x+dx*scale, y+151*scale), CORAL, 5)
    for i in range(heat):
        dx = (i-(heat-1)/2)*55
        xs = x+dx*scale
        p.line([(xs+9*math.sin(j/10+t*3)*scale, y-j*scale) for j in range(91, 158, 3)], BLUE, 4)


def boiling_diagram(p, t, mode):
    if mode == "boil-compare":
        p.text((360, 426), "两口开口锅 · 同一气压", 29, INK, "mm")
        for x, heat, label in [(190, 1, "小火"), (530, 3, "大火")]:
            open_pot(p, x, 670, .65, heat, t)
            p.text((x, 829), label, 30, INK, "mm")
            p.rr((x-97, 873, x+97, 930), INK, r=18)
            p.text((x, 902), "约 100°C", 30, PAPER, "mm")
        p.text((360, 1005), "汽化快慢不同，水的沸点相同", 27, TEAL, "mm")
        return
    open_pot(p, 360, 666, 1.15, 3 if mode != "boil-predict" else 1, t)
    descriptions = {
        "boil-pot": ("开口锅里的水已沸腾", "橙箭头表示锅底输入热量"),
        "boil-predict": ("同一口锅，已经煮开", "火再开大，水温还会上升吗？"),
        "boil-phase": ("气泡里的水蒸气向上离开", "输入热量支持液态水变成水蒸气"),
        "boil-limits": ("开口锅和外面的空气相通", "约 100°C 对应约一个标准大气压"),
        "boil-recap": ("纯水 · 同气压 · 持续沸腾", "添火让汽化更快，水温仍接近沸点"),
    }
    heading, note = descriptions[mode]
    p.text((360, 442), heading, 29, INK, "mm")
    p.text((360, 974), note, 27, TEAL, "mm")


DRAW = {"dualMic": mic_diagram, "lcdColor": rgb_diagram, "openBoiling": boiling_diagram}


def render_frame(topic, scene, local, duration, episode, scale=1):
    return layout.render_frame(topic, scene, local, duration, episode, scale, draw=DRAW, modes=MODES)


def cover(topic, episode, scale=1):
    return layout.cover(topic, episode, scale, draw=DRAW, modes=MODES, split_at_comma=True)
