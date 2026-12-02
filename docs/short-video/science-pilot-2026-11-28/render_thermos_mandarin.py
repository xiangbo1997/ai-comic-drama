"""提问、预测、动态对比和迁移练习的保温杯图解样片。"""
from pathlib import Path
from functools import lru_cache
import json
import math
import subprocess

from PIL import Image, ImageDraw, ImageFont

BASE = Path(__file__).resolve().parent
ROOT = BASE / "thermos-v4-mandarin" if (BASE / "thermos-v4-mandarin").is_dir() else BASE
W, H, FPS = 720, 1280, 24
BG, INK, MUTED = "#F8F4EB", "#213A41", "#71837F"
ORANGE, TEAL, GOLD = "#EE7549", "#218980", "#DBAC48"
FONT = "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"


@lru_cache(maxsize=32)
def font(size):
    return ImageFont.truetype(FONT, size)


def text(d, xy, value, size=26, fill=INK, anchor=None):
    d.text(xy, value, font=font(size), fill=fill, anchor=anchor)


def ease(t):
    t = max(0, min(1, t))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * max(0, min(1, t))


def arrow(d, a, b, color=ORANGE, width=5, head=12):
    d.line([a, b], fill=color, width=width)
    angle = math.atan2(b[1] - a[1], b[0] - a[0])
    d.polygon([b, (b[0] - head * math.cos(angle - .45), b[1] - head * math.sin(angle - .45)),
               (b[0] - head * math.cos(angle + .45), b[1] - head * math.sin(angle + .45))], fill=color)


def moving_arrow(d, a, b, t, color=ORANGE, speed=.65):
    u = (t * speed) % 1
    x, y = mix(a[0], b[0], u), mix(a[1], b[1], u)
    vx, vy = b[0] - a[0], b[1] - a[1]
    length = max(1, math.hypot(vx, vy))
    arrow(d, (x - vx / length * 28, y - vy / length * 28), (x, y), color, 4, 10)


def badge(d, box, value, fill=TEAL, size=24):
    d.rounded_rectangle(box, radius=17, fill=fill)
    text(d, ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2 - 2), value, size, "white", "mm")


def card(d, box, fill="white", outline=None):
    d.rounded_rectangle((box[0], box[1] + 5, box[2], box[3] + 5), radius=28, fill="#E7E8DE")
    d.rounded_rectangle(box, radius=28, fill=fill, outline=outline, width=2)


def cup(d, cx, top=400, scale=1, cut=False, cold=False, gap=True, lid=True, highlight=False):
    def box(x1, y1, x2, y2):
        return cx + x1 * scale, top + y1 * scale, cx + x2 * scale, top + y2 * scale
    def rr(b, rad, fill, outline=None, width=2):
        bounds = tuple(round(v) for v in box(*b))
        radius = max(0, min(int(rad * scale), (bounds[3] - bounds[1]) // 2 - 1))
        d.rounded_rectangle(bounds, radius=radius, fill=fill, outline=outline, width=width)
    rr((-115, 45, 115, 440), 49, "#B6C7CA", INK)
    if cut:
        rr((-101, 59, 101, 423), 40, "#DDF1E9" if gap else "#C9D4CE", TEAL)
        rr((-66, 51, 66, 389), 27, "#CAD1D1", INK)
        rr((-54, 66, 54, 377), 20, "#B6E0ED" if cold else "#F8BC87")
        if highlight:
            for x in [-68, 68]:
                d.line([(cx + x * scale, top + 100 * scale), (cx + x * scale, top + 350 * scale)], fill=GOLD, width=max(3, int(5 * scale)))
    else:
        rr((-101, 59, 101, 423), 39, TEAL)
        text(d, (cx, top + 235 * scale), "保温杯", max(18, int(29 * scale)), "white", "mm")
        d.line([(cx - 73 * scale, top + 100 * scale), (cx - 73 * scale, top + 355 * scale)], fill="#8DC3B5", width=4)
    if lid:
        rr((-125, 0, 125, 54), 17, INK)
        rr((-105, 40, 105, 50), 5, "#729A99")


def gas(d, box, t, count, hot=False, shrink=1):
    x1, y1, x2, y2 = box
    for k in range(count):
        # 运动和颜色仅帮助理解粒子与能量交换，不表示真实分子尺度或数值模拟。
        u = (k * .618 + t * (.15 + k % 4 * .03)) % 1
        v = .5 + .43 * math.sin(k * 2.399 + t * (1.3 + k % 3 * .4))
        x, y = mix(x1, x2, u), mix(y1, y2, v)
        r = max(1, 5 * shrink)
        d.ellipse((x - r, y - r, x + r, y + r), fill=ORANGE if hot and u < .6 else "#78AC9D")


def waves(d, x1, x2, y, t, color=ORANGE, amp=7):
    if x2 <= x1:
        return
    points = [(x, y + math.sin((x - x1) / 10 - t * 5) * amp) for x in range(int(x1), int(x2), 2)]
    if len(points) > 1:
        d.line(points, fill=color, width=4)


HEADERS = [
    ("同一杯热水", "换个杯子，就凉得慢？"),
    ("先别急着看答案", "你觉得，关键在哪？"),
    ("拆开看看", "秘密就在这圈夹层"),
    ("把夹层放大", "同样两面杯壁，对比看"),
    ("还有一条热路", "真空也挡不住它"),
    ("那么问题来了", "它能永远保温吗？"),
    ("换成冰水，再想一次", "热量这回往哪儿走？"),
    ("原来如此", "保温，是让传热变慢"),
]
STEPS = ["看现象", "先预测", "找结构", "做对比", "补原理", "看边界", "换情境", "记重点"]


def frame(scene, t, duration, script, global_t=0):
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    d.ellipse((505, -180, 900, 220), fill="#E4EDE0")
    d.ellipse((-230, 805, 115, 1150), fill="#F7E7D7")
    text(d, (44, 44), "生活原理小课堂", 25, MUTED)
    badge(d, (553, 37, 676, 80), f"{scene+1:02} / 08", size=23)
    text(d, (44, 123), HEADERS[scene][0], 36, MUTED)
    text(d, (44, 184), HEADERS[scene][1], 43, INK)
    text(d, (44, 265), STEPS[scene], 25, TEAL)
    d.line((145, 282, 675, 282), fill="#D9E1D5", width=2)
    if scene == 0:
        for x in [192, 526]:
            card(d, (x - 145, 359, x + 145, 909))
        # 两杯起始条件相同；箭头只表现散热趋势，不给具体温度/保温小时数。
        d.rounded_rectangle((104, 452, 269, 735), radius=32, fill="#E8DDD0", outline=INK, width=3)
        d.rounded_rectangle((117, 468, 256, 718), radius=23, fill="#F8BC87")
        d.arc((238, 510, 311, 648), 270, 90, fill=INK, width=8)
        cup(d, 526, 410, .68)
        for k in range(3):
            moving_arrow(d, (120 + k * 65, 470), (98 + k * 80, 376), t + k * .45)
        moving_arrow(d, (526, 432), (526, 371), t, speed=.32)
        text(d, (192, 795), "普通杯", 28, INK, "mm")
        text(d, (526, 795), "真空保温杯", 28, INK, "mm")
        text(d, (360, 861), "相同起始热水 · 散热趋势示意", 23, MUTED, "mm")
        badge(d, (144, 941, 576, 998), "不是更会加热，是更会隔热", size=25)
    elif scene == 1:
        cup(d, 360, 335, .85, cut=True)
        for y, code, value in [(800, "A", "杯壁越厚越保温？"), (899, "B", "内外壁之间的夹层？")]:
            card(d, (60, y, 660, y + 80))
            badge(d, (79, y + 16, 130, y + 64), code, fill=ORANGE if code == "A" else TEAL)
            text(d, (155, y + 23), value, 29)
        if t > duration - .85:
            p = (t - (duration - .85)) / .85
            d.arc((590, 691, 644, 745), -90, -90 + 360 * p, fill=TEAL, width=5)
            text(d, (360, 755), "留一秒，想一想", 23, MUTED, "mm")
    elif scene == 2:
        reveal = ease(t / 1.2)
        cup(d, 360, 350, 1, cut=True)
        for side in [-1, 1]:
            x = 360 + side * (126 + 50 * reveal)
            d.line([(x, 427), (x, 703)], fill="#B4CDC4", width=10)
            gas(d, (360 + side * 86 - 7, 465, 360 + side * 86 + 7, 700), t,
                max(2, 20 - int(ease((t - .5) / 1.8) * 18)))
        if t > .75:
            badge(d, (40, 837, 680, 904), "真空夹层：大部分空气被抽走", size=28)
            text(d, (360, 944), "注意：被抽空的是夹层，不是装水的地方", 24, MUTED, "mm")
        d.line([(466, 580), (598, 580), (598, 807)], fill=TEAL, width=3)
        d.ellipse((462, 576, 470, 584), fill=TEAL)
    elif scene == 3:
        for x, name, count in [(190, "空气多", 24), (530, "气体很少", 3)]:
            card(d, (x - 145, 368, x + 145, 852))
            text(d, (x, 412), name, 29, INK, "mm")
            d.rounded_rectangle((x - 111, 465, x - 87, 732), radius=9, fill=ORANGE)
            d.rounded_rectangle((x + 87, 465, x + 111, 732), radius=9, fill="#9EBDB5")
            gas(d, (x - 75, 480, x + 75, 719), t, count, hot=True)
            for k in range(3 if count > 3 else 1):
                moving_arrow(d, (x - 74, 540 + k * 62), (x + 75, 540 + k * 62), t + k * .33, speed=.6 if count > 3 else .2)
            text(d, (x, 795), "气体传热较强" if count > 3 else "气体传热减弱", 25, ORANGE if count > 3 else TEAL, "mm")
        badge(d, (80, 902, 640, 969), "减少气体导热 + 抑制对流", size=29)
        text(d, (360, 1000), "粒子、箭头只表达定性关系，不是数值模拟", 21, MUTED, "mm")
    elif scene == 4:
        card(d, (51, 360, 669, 917))
        d.rounded_rectangle((132, 443, 159, 785), radius=9, fill=ORANGE)
        d.rounded_rectangle((560, 443, 587, 785), radius=9, fill="#9EBDB5")
        text(d, (360, 408), "真空间隙", 27, TEAL, "mm")
        coated = t > duration * .42
        if coated:
            d.line((162, 443, 162, 785), fill=GOLD, width=10)
            for x in range(168, 221, 13):
                d.line((x, 449, x - 18, 469), fill="#F0D994", width=2)
        count = 2 if coated else 4
        for k in range(count):
            x2 = mix(181, 556, (t * .45 + k * .24) % 1)
            waves(d, max(181, x2 - 100), x2, 500 + k * (140 if coated else 65), t, GOLD if coated else ORANGE)
        text(d, (360, 840), "低发射率表面 → 辐射散热减少" if coated else "热辐射仍能跨过真空", 27, INK, "mm")
        text(d, (360, 970), "表面效果为原理示意，仍存在辐射传热", 23, MUTED, "mm")
        badge(d, (82, 1010, 638, 1062), "真空 + 低发射率表面，分工合作", size=23)
    elif scene == 5:
        cup(d, 360, 374, 1, cut=True, highlight=True)
        if t < duration * .37:
            text(d, (565, 448), "？", 87, ORANGE, "mm")
        else:
            for k in range(3):
                moving_arrow(d, (290 + k * 70, 439), (261 + k * 96, 338), t + k * .4, speed=.34)
            badge(d, (84, 872, 636, 943), "杯口、杯盖：仍有热量散失", size=28)
            text(d, (360, 989), "延缓降温，不是永久恒温", 29, ORANGE, "mm")
    elif scene == 6:
        cup(d, 360, 373, .98, cut=True, cold=True, highlight=True)
        for k in range(3):
            y = 530 + k * 85
            moving_arrow(d, (650, y), (435, y), t + k * .4, color=ORANGE, speed=.28)
        text(d, (594, 458), "较暖环境", 24, ORANGE, "mm")
        badge(d, (103, 881, 617, 947), "外界热量 → 冷饮", size=32)
        text(d, (360, 992), "不是制造冷气，而是延缓升温", 29, TEAL, "mm")
    else:
        for x, cold in [(194, False), (526, True)]:
            cup(d, x, 370, .68, cut=True, cold=cold, highlight=True)
            moving_arrow(d, (625, 531) if cold else (132, 531), (565, 531) if cold else (62, 531), t,
                         color=ORANGE, speed=.3)
            text(d, (x, 731), "保冷" if cold else "保温", 31, TEAL if cold else ORANGE, "mm")
        labels = [("1", "真空夹层", "少一些气体传热"), ("2", "反射表面", "少一些辐射散热")]
        for k, (number, title, desc) in enumerate(labels):
            y = 788 + k * 103
            card(d, (56, y, 664, y + 87))
            badge(d, (76, y + 17, 125, y + 67), number)
            text(d, (145, y + 12), title, 28)
            text(d, (145, y + 49), desc, 23, MUTED)
        text(d, (360, 1044), "同一个道理：让热量进出变慢", 28, TEAL, "mm")
    # 字幕按原句分段显示；完整SRT保存原文。字幕时间不覆盖思考停顿。
    cues = script["scenes"][scene].get("subtitleCues", [])
    spoken = cues[0]["text"] if cues else script["scenes"][scene]["narration"]
    for cue in cues:
        if cue["startSec"] <= t:
            spoken = cue["text"]
        else:
            break
    if cues and t >= cues[-1]["endSec"]:
        spoken = cues[-1]["text"]
    d.rounded_rectangle((32, 1095, 688, 1214), radius=23, fill=INK)
    lines = [spoken[i:i + 20] for i in range(0, len(spoken), 20)]
    for k, line in enumerate(lines):
        text(d, (360, 1151 + (k - (len(lines) - 1) / 2) * 41), line, 29, "#FFFFFF", "mm")
    text(d, (40, 1234), "原理示意 · 非实拍实验", 21, MUTED)
    for k in range(8):
        x = 44 + k * 79
        d.rectangle((x, 94, x + 70, 98), fill=TEAL if k < scene else "#DCE1D5")
        if k == scene:
            d.rectangle((x, 94, x + max(1, 70 * t / duration), 98), fill=ORANGE)
    return im


def probe(path):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)], text=True))


def stamp(value):
    ms = round(value * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def main():
    script = json.loads((ROOT / "script.json").read_text())
    timeline, cursor = [], 0
    for scene in script["scenes"]:
        speech = probe(ROOT / "assets" / (scene["key"] + ".mp3"))
        duration = math.ceil((speech + scene["pauseAfterSec"]) * FPS) / FPS
        timeline.append({"key": scene["key"], "startSec": cursor, "speechSec": speech, "durationSec": duration, "narration": scene["narration"]})
        cursor += duration
    if cursor > 65:
        raise RuntimeError("讲述过长，先保留原音再审查脚本，不截断或强行加速。")
    # 保留完整原句，使用服务返回的词边界定位分句；不按字数均分音频。
    import re
    for scene, timing in zip(script["scenes"], timeline):
        parts = [x for x in re.findall(r"[^，：。？！]+[，：。？！]?", scene["narration"]) if x]
        boundaries = json.loads((ROOT / "assets" / (scene["key"] + "-boundaries.json")).read_text())
        clean = lambda value: re.sub(r"[\s，：。？！、；,.!?;:]", "", value)
        chars = []
        for boundary in boundaries:
            value = clean(boundary["text"])
            start = boundary["offset"] / 10_000_000
            end = (boundary["offset"] + boundary["duration"]) / 10_000_000
            for ch in value:
                chars.append((ch, start, end))
        if "".join(x[0] for x in chars) != clean(scene["narration"]):
            raise RuntimeError("语音返回词边界与口播原文不符，先核对，不冒充字幕通过。")
        offset, cues = 0, []
        for part in parts:
            count = len(clean(part))
            start, end = chars[offset][1], chars[offset + count - 1][2]
            if end > timing["speechSec"] + .05:
                raise RuntimeError("服务词边界超出实测音长，保留素材核对。")
            cues.append({"startSec": start, "endSec": min(end, timing["speechSec"]), "text": part})
            offset += count
        scene["subtitleCues"] = cues
    (ROOT / "render-script.json").write_text(json.dumps(script, ensure_ascii=False, indent=2) + "\n")
    for i, (scene, timing) in enumerate(zip(script["scenes"], timeline)):
        target = ROOT / "assets" / (scene["key"] + ".mp4")
        cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "pipe:0", "-i", str(ROOT / "assets" / (scene["key"] + ".mp3")), "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-threads", "2", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-af", "highpass=f=70,acompressor=threshold=0.16:ratio=2:attack=15:release=150,loudnorm=I=-16:TP=-1.5:LRA=7,apad", "-t", str(timing["durationSec"]), "-movflags", "+faststart", str(target)]
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
            for n in range(round(timing["durationSec"] * FPS)):
                proc.stdin.write(frame(i, n / FPS, timing["durationSec"], script).tobytes())
            proc.stdin.close()
            if proc.wait() != 0:
                raise RuntimeError("FFmpeg failed; no voice regeneration")
        frame(i, timing["durationSec"] * .7, timing["durationSec"], script).save(ROOT / "assets" / (scene["key"] + ".jpg"), quality=93)
        print(f"已完成 {scene['key']}：{timing['durationSec']:.2f}秒", flush=True)
    concat = ROOT / "assets" / "concat.txt"
    concat.write_text("\n".join("file '" + t["key"] + ".mp4'" for t in timeline) + "\n")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(concat), "-c", "copy", "-movflags", "+faststart", str(ROOT / "video.mp4")], check=True)
    (ROOT / "timeline.json").write_text(json.dumps(timeline, ensure_ascii=False, indent=2) + "\n")
    subtitles = []
    for scene, timing in zip(script["scenes"], timeline):
        for cue in scene["subtitleCues"]:
            subtitles.append(f"{len(subtitles)+1}\n{stamp(timing['startSec']+cue['startSec'])} --> {stamp(timing['startSec']+cue['endSec'])}\n{cue['text']}")
    (ROOT / "subtitles.srt").write_text("\n\n".join(subtitles) + "\n")
    frame(1, 1, timeline[1]["durationSec"], script).save(ROOT / "cover.jpg", quality=95)
    sheet = Image.new("RGB", (960, 854), BG)
    for i in range(8):
        shot = Image.open(ROOT / "assets" / f"s{i+1}.jpg").resize((240, 427))
        sheet.paste(shot, ((i % 4) * 240, (i // 4) * 427))
    sheet.save(ROOT / "storyboard.jpg", quality=94)
    print(json.dumps({"durationSec": probe(ROOT / "video.mp4"), "output": str(ROOT / "video.mp4")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
