"""听觉掩蔽、显像管扫描与等离子子像素的定性图解。"""

import math

from convection import BLUE, CORAL, GOLD, INK, MUTED, PAPER, TEAL, mix
import optics_thermostat as layout

MODES = {
    "soundMasking": ("mask-room", "mask-predict", "mask-band", "mask-compare", "mask-limits", "mask-recap"),
    "crtScan": ("crt-set", "crt-predict", "crt-beam", "crt-raster", "crt-refresh", "crt-recap"),
    "plasmaCell": ("plasma-set", "plasma-pixel", "plasma-uv", "plasma-compare", "plasma-rgb", "plasma-recap"),
}

VIOLET = "#715896"
DARK = "#102E39"
GREEN = "#57B981"


def sound_plot(p, top, phase, masked, heading, overlap=True):
    p.rr((58, top, 662, top+224), "#EDF1E8", r=23, outline="#CCD9D1", width=2)
    p.text((82, top+22), heading, 28, INK)
    left, right = 96, 624
    floor = top+176
    p.arrow((left, floor), (right, floor), MUTED, 3)
    p.arrow((left, floor), (left, top+65), MUTED, 3)
    p.text((111, top+65), "强度", 20, MUTED)
    p.text((566, floor+10), "频率", 20, MUTED)
    speech = []
    for i in range(91):
        x = i/90
        level = (27 + 16*math.sin(i*.20+phase)**2) * math.exp(-((x-.43)/.23)**2)
        speech.append((left+9+x*502, floor-9-level*1.65))
    if masked:
        band_start, band_end = (left+12, right-14) if overlap else (491, right-14)
        p.rr((band_start, floor-47, band_end, floor-4), "#DCCFE9", r=6)
        p.line([(band_start, floor-47), (band_end, floor-47)], VIOLET, 4)
    p.line(speech, CORAL, 5)


def masking(p, t, mode):
    phase = t*2.4
    if mode in ("mask-room", "mask-predict"):
        # 同一办公室的说话者、白噪声播放器和戴耳机的听者。
        p.rr((57, 390, 663, 884), "#E5EAE1", r=29)
        p.line([(81, 745), (642, 745)], "#BBC9BF", 4)
        for x, y, shirt in ((164, 563, CORAL), (299, 504, MUTED), (511, 742, TEAL)):
            p.rr((x-60, y+46, x+60, y+131), shirt, r=34, outline=INK, width=3)
            p.ellipse((x-38, y-30, x+38, y+57), "#E2B991", outline=INK, width=3)
            p.ellipse((x-40, y-35, x+39, y+1), DARK)
            p.ellipse((x+15, y+11, x+21, y+17), INK)
            p.line([(x+19, y+35), (x+31, y+34+3*math.sin(8*t))], INK, 3)
        p.rr((491, 740, 509, 773), "#F1EBF7", r=8, outline=VIOLET, width=4)
        p.text((205, 430), "同事在交谈", 29, INK, "mm")
        p.rr((512, 447, 621, 621), DARK, r=21)
        p.rr((523, 462, 610, 601), "#DDD3E8", r=10)
        wave = [(532+i*1.22, 545+10*(math.sin(i*2.1+phase)+.6*math.sin(i*3.7-phase))) for i in range(58)]
        p.line(wave, VIOLET, 3)
        p.text((567, 500), "白噪声", 20, VIOLET, "mm")
        for color, points in ((CORAL, [(201, 574), (326, 653), (468, 727)]),
                              (VIOLET, [(562, 634), (540, 688), (516, 725)])):
            start, mid, end = points
            p.line([start, mid], color, 5)
            p.arrow(mid, end, color, 5)
            for i in range(4):
                u = (t*.8+i/4)%1
                left, right, q = (start, mid, u*2) if u < .5 else (mid, end, 2*u-1)
                x, y = [left[j]+(right[j]-left[j])*q for j in range(2)]
                p.ellipse((x-5, y-5, x+5, y+5), color)
        p.text((360, 943), "谈话声与白噪声都到了耳边", 30, TEAL, "mm")
        return
    if mode == "mask-band":
        p.text((360, 435), "放大重叠的频带", 36, INK, "mm")
        sound_plot(p, 519, phase, True, "同一频率范围内，两路声音叠在一起")
        p.text((360, 824), "橙线是谈话，紫色是额外声", 28, INK, "mm")
        p.text((360, 910), "这段频带里，两路声音都存在", 31, TEAL, "mm")
        return
    if mode == "mask-compare":
        sound_plot(p, 381, phase, False, "A · 只听背景谈话")
        sound_plot(p, 631, phase, True, "B · 加进白噪声")
        p.text((360, 912), "上下橙线相同，紫带只出现在 B", 28, INK, "mm")
        p.text((360, 970), "多一层背景，谈话更难辨清", 30, TEAL, "mm")
        return
    if mode == "mask-limits":
        sound_plot(p, 381, phase, True, "声音的频带有较大重叠")
        sound_plot(p, 631, phase, True, "改用另一种偏高频的窄带声", False)
        p.text((360, 924), "频带错开时，本例掩蔽更弱", 29, TEAL, "mm")
        return
    p.text((360, 432), "谈话还在，辨识变难", 35, INK, "mm")
    p.rr((98, 508, 622, 854), "#EBEBE1", r=26)
    p.ellipse((276, 552, 444, 733), "#E2B991", outline=INK, width=4)
    p.ellipse((301, 611, 336, 666), None, outline=INK, width=4)
    for color, y in ((CORAL, 648), (VIOLET, 708)):
        points = [(121+i*2, y+12*math.sin(i*.23+phase)) for i in range(83)]
        p.line(points, color, 5)
        p.arrow(points[-1], (305, 636), color, 5)
    p.text((362, 792), "耳边仍收到两路声音", 28, INK, "mm")
    p.text((360, 943), "听觉掩蔽改变的是辨认难度", 31, TEAL, "mm")


def raster_position(t, columns=12, rows=7):
    index = int(t*13) % (columns*rows)
    return divmod(index, columns)


def raster_panel(p, x, y, width, height, t, full=False, persistence=False):
    columns, rows = 12, 7
    row, col = raster_position(t, columns, rows)
    p.rr((x, y, x+width, y+height), DARK, r=13, outline="#577676", width=4)
    dx, dy = (width-24)/columns, (height-26)/rows
    for r in range(rows):
        for c in range(columns):
            painted = full or r*columns+c <= row*columns+col
            pattern = ((c-6)**2+(r-3)**2*3 < 18) or r == 5
            color = ("#74C1A4" if pattern else "#335862") if painted else "#1A3841"
            if persistence and pattern:
                age = (row*columns+col-r*columns-c) % (columns*rows)
                color = mix("#1A3841", "#74C1A4", max(.12, 1-age/90))
            px, py = x+12+c*dx, y+13+r*dy
            p.rr((px, py, px+dx-2, py+dy-2), color, r=1)
    if not full:
        cx, cy = x+12+(col+.5)*dx, y+13+(row+.5)*dy
        p.ellipse((cx-5, cy-5, cx+5, cy+5), GOLD)


def crt(p, t, mode):
    if mode in ("crt-set", "crt-predict"):
        p.rr((99, 402, 621, 906), "#B5C8BB", r=47, outline=INK, width=8)
        raster_panel(p, 129, 437, 462, 382, t, full=mode == "crt-set")
        p.ellipse((470, 843, 507, 880), DARK)
        p.ellipse((520, 843, 557, 880), DARK)
        p.text((360, 971), "老电视的屏幕怎样逐行发光？", 29, TEAL, "mm")
        return
    if mode == "crt-beam":
        p.line([(117, 616), (252, 616), (565, 459), (602, 468),
                (602, 858), (565, 865), (252, 711), (117, 711), (117, 616)], INK, 7)
        p.rr((129, 632, 218, 696), "#B6CDC2", r=13, outline=INK, width=3)
        row, _ = raster_position(t)
        hit = 511+row*48
        p.line([(217, 664), (278, 664), (592, hit)], GOLD, 8)
        p.line([(592, 477), (592, 850)], GREEN, 9)
        p.ellipse((579, hit-13, 605, hit+13), CORAL)
        p.text((171, 770), "电子枪", 27, INK, "mm")
        p.text((360, 458), "偏转改变落点", 26, TEAL, "mm")
        p.text((562, 927), "荧光层", 27, INK, "mm")
        p.text((360, 1000), "电子束打到哪里，哪里发光", 28, TEAL, "mm")
        return
    if mode == "crt-refresh":
        p.text((360, 421), "亮过的位置，逐渐变暗", 31, INK, "mm")
        raster_panel(p, 91, 482, 538, 367, t, persistence=True)
        p.text((360, 925), "先扫过的区域渐暗，下一轮再刷新", 27, TEAL, "mm")
        return
    p.text((214, 424), "逐行扫过", 31, INK, "mm")
    p.text((504, 424), "扫出的图案", 31, INK, "mm")
    raster_panel(p, 64, 480, 284, 295, t)
    raster_panel(p, 372, 480, 284, 295, t, True)
    p.text((360, 837), "黄点是此刻落点，亮格表示扫描示意", 24, MUTED, "mm")
    p.text((360, 935), "逐行写出，下一轮继续刷新" if mode != "crt-raster" else "实际扫描更快，这里减速演示", 27, TEAL, "mm")


def plasma_unit(p, x, y, width, height, powered, t, color=GREEN):
    shell = (x, y, x+width, y+height)
    p.rr(shell, "#E9EAEF", r=24, outline=INK, width=3)
    p.line([(x+22, y+38), (x+width-22, y+38)], CORAL if powered else MUTED, 7)
    p.line([(x+22, y+height-33), (x+width-22, y+height-33)], BLUE, 7)
    mid = x+width/2
    for i in range(9):
        px = x+24+(i%3)*(width-48)/3+(i*7)%16
        py = y+70+(i//3)*(height-141)/3+4*math.sin(i+t*3)
        p.ellipse((px-4, py-4, px+4, py+4), VIOLET if powered else "#A6B2BD")
    if powered:
        p.line([(mid-20, y+66), (mid+12, y+97), (mid-2, y+125), (mid+22, y+154)], VIOLET, 6)
        p.arrow((mid+17, y+148), (x+width-17, y+height*.70), VIOLET, 5)
    p.line([(x+width-15, y+57), (x+width-15, y+height-47)], color if powered else "#A3ADA7", 9)
    if powered:
        for sign in (-1, 0, 1):
            p.arrow((x+width+5, y+height*.67), (x+width+36, y+height*.67+sign*28), color, 4)


def plasma(p, t, mode):
    if mode == "plasma-set":
        p.rr((85, 415, 635, 822), INK, r=27)
        p.rr((103, 436, 617, 804), DARK, r=12)
        for i in range(18):
            x, y = 137+(i%6)*75, 477+(i//6)*100
            color = (CORAL, GREEN, BLUE)[i%3] if (i+int(t*3)) % 5 else "#29474B"
            p.rr((x, y, x+49, y+68), color, r=7)
        p.line([(360, 821), (360, 898), (266, 898), (454, 898)], INK, 9)
        p.text((360, 967), "每个发光小格都可控制", 29, TEAL, "mm")
        return
    if mode == "plasma-rgb":
        for i, (name, color) in enumerate((("红", CORAL), ("绿", GREEN), ("蓝", BLUE))):
            x = 105+i*180
            p.text((x+56, 461), name, 31, INK, "mm")
            plasma_unit(p, x, 531, 108, 270, i != int(t*.75)%3, t, color)
        p.text((360, 935), "三个子像素的亮度配出颜色", 28, TEAL, "mm")
        return
    if mode == "plasma-compare":
        for x, label, powered in ((82, "放电脉冲", True), (402, "无放电脉冲", False)):
            p.text((x+102, 454), label, 31, INK, "mm")
            plasma_unit(p, x, 521, 204, 308, powered, t)
        p.text((360, 947), "有放电：激发荧光粉    无放电：格子暗", 26, TEAL, "mm")
        return
    if mode == "plasma-pixel":
        plasma_unit(p, 173, 487, 347, 363, False, t)
        p.text((363, 424), "一个子像素的截面", 31, INK, "mm")
        p.text((273, 676), "密封气体", 29, VIOLET, "mm")
        p.text((545, 581), "荧光粉", 25, INK, "mm")
        p.line([(539, 605), (510, 605)], INK, 3)
        p.text((360, 929), "上下色线：简化示意的电极", 27, TEAL, "mm")
        return
    plasma_unit(p, 173, 487, 347, 363, True, t)
    p.text((363, 424), "一个子像素的截面", 31, INK, "mm")
    p.text((212, 458), "电极", 22, CORAL, "mm")
    p.text((262, 685), "气体放电", 24, VIOLET, "mm")
    p.text((354, 768), "紫箭头：紫外线", 24, VIOLET, "mm")
    p.text((560, 573), "荧光粉", 24, INK, "mm")
    p.line([(539, 602), (509, 602)], INK, 3)
    p.text((560, 786), "可见光", 24, TEAL, "mm")
    p.text((360, 923), "荧光粉受紫外线激发后发可见光", 29, TEAL, "mm")


DRAW = {"soundMasking": masking, "crtScan": crt, "plasmaCell": plasma}


def render_frame(topic, scene, local, duration, episode, scale=1):
    return layout.render_frame(topic, scene, local, duration, episode, scale, draw=DRAW, modes=MODES)


def cover(topic, episode, scale=1):
    return layout.cover(topic, episode, scale, draw=DRAW, modes=MODES, split_at_comma=True)
