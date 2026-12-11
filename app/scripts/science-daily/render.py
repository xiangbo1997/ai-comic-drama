"""统一系列的可控教学图解与封面，不执行模型代码或请求生成模型。"""
from pathlib import Path
from functools import lru_cache
import argparse
import hashlib
import json
import math
import re
import subprocess
import unicodedata

from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 720, 1280, 24
BG, INK, TEAL, ORANGE, GOLD = "#F7F1E5", "#183B40", "#16877E", "#F07742", "#F3C458"
FONT = "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"
SERIES = "这东西，凭什么？"


@lru_cache(maxsize=24)
def font(size):
    return ImageFont.truetype(FONT, size)


def text(d, xy, s, size=26, fill=INK, anchor=None):
    d.text(xy, s, font=font(size), fill=fill, anchor=anchor)


def lines(s, n):
    return [s[i:i+n] for i in range(0, len(s), n)]


def multiline(d, xy, s, size=32, width=17, fill=INK, gap=10):
    for i, line in enumerate(lines(s, width)):
        text(d, (xy[0], xy[1] + i * (size + gap)), line, size, fill)


def badge(d, box, s, fill=TEAL, size=26):
    bounds = tuple(round(x) for x in box)
    d.rounded_rectangle(bounds, radius=min(18, (bounds[3]-bounds[1])//2-1), fill=fill)
    text(d, ((box[0]+box[2])/2, (box[1]+box[3])/2-2), s, size, "white", "mm")


def arrow(d, a, b, color=ORANGE, width=5):
    d.line([a, b], fill=color, width=width)
    angle = math.atan2(b[1]-a[1], b[0]-a[0])
    d.polygon([b, (b[0]-13*math.cos(angle-.45), b[1]-13*math.sin(angle-.45)),
               (b[0]-13*math.cos(angle+.45), b[1]-13*math.sin(angle+.45))], fill=color)


def flow(d, a, b, t, count=2, color=ORANGE):
    for k in range(count):
        u = (t*.35+k/max(1,count)) % 1
        x, y = a[0]+(b[0]-a[0])*u, a[1]+(b[1]-a[1])*u
        length = max(1, math.dist(a,b))
        arrow(d, (x-(b[0]-a[0])/length*25, y-(b[1]-a[1])/length*25), (x,y), color, 4)


def object_shape(d, kind, cx, cy, scale=1, tint=TEAL):
    def b(x1,y1,x2,y2):
        return tuple(round(x) for x in (cx+x1*scale,cy+y1*scale,cx+x2*scale,cy+y2*scale))
    def rr(box, radius, fill, outline=INK):
        bounds=b(*box); r=max(0,min(round(radius*scale),(bounds[3]-bounds[1])//2-1))
        d.rounded_rectangle(bounds,radius=r,fill=fill,outline=outline,width=max(2,round(3*scale)))
    if kind in ["cup", "bottle"]:
        rr((-90,-145,90,150),35,"#BCD1CD")
        rr((-75,-128,75,135),28,tint)
        rr((-101,-182,101,-136),12,INK)
        d.line([b(-57,-100,-57,100)[:2],b(-57,-100,-57,100)[2:]], fill="#C4E4D7",width=max(2,round(5*scale)))
    elif kind == "microwave":
        rr((-145,-104,145,105),22,"#B7C9C8")
        rr((-126,-83,78,83),12,INK)
        rr((-112,-70,65,70),10,"#4C6C6B")
        for x in range(-99,60,17):
            for y in range(-57,63,17):d.ellipse(b(x-2,y-2,x+2,y+2),fill="#C0D4C7")
        for y in [-40,10,60]:d.ellipse(b(102,y-11,124,y+11),fill=TEAL,outline=INK,width=2)
    elif kind == "bulb":
        d.ellipse(b(-83,-145,83,20),fill="#F4CE70",outline=INK,width=3)
        rr((-42,-8,42,75),12,"#9CB9B4")
        for y in [16,35,54]:d.line([b(-36,y,36,y)[:2],b(-36,y,36,y)[2:]],fill=INK,width=3)
    elif kind == "pan":
        d.ellipse(b(-125,-85,125,105),fill="#718D88",outline=INK,width=5)
        d.ellipse(b(-106,-67,106,83),fill="#ADC9BF",outline=INK,width=3)
        d.line([b(95,-10,198,-80)[:2],b(95,-10,198,-80)[2:]],fill=INK,width=max(8,round(15*scale)))
    elif kind == "window":
        rr((-126,-142,126,142),18,"#B7C9C8")
        rr((-106,-120,106,120),11,"#B5DBDE")
        d.line([b(-80,-86,56,48)[:2],b(-80,-86,56,48)[2:]],fill="white",width=4)
    elif kind == "pipe":
        rr((-138,-40,138,40),20,"#ADC9C5")
        rr((-120,-20,120,20),10,"#DEF0E6")
    elif kind == "pressureCooker":
        rr((-110,-55,110,110),25,"#ADC9C5")
        rr((-125,-80,125,-48),12,INK)
        rr((-30,-107,30,-81),9,ORANGE)
        rr((61,-104,73,-80),4,TEAL)
        for x in [-145,112]: rr((x,-25,x+33,5),5,INK)
    elif kind == "balloonCan":
        d.ellipse(b(-160,-110,-20,60),fill=ORANGE,outline=INK,width=3)
        d.line([b(-90,60,-90,135)[:2],b(-90,60,-90,135)[2:]],fill=INK,width=2)
        rr((22,-50,153,58),19,"#ADC9C5")
        for x in [39,127]: d.line([b(x,-43,x,50)[:2],b(x,-43,x,50)[2:]],fill=INK,width=3)
    else:
        rr((-103,-97,103,100),16,tint)
        d.polygon([b(-103,-97,-103,-97)[:2],b(-62,-136,-62,-136)[:2],b(143,-136,143,-136)[:2],b(103,-97,103,-97)[:2]],fill="#B9CFC4",outline=INK)
        d.polygon([b(103,-97,103,-97)[:2],b(143,-136,143,-136)[:2],b(143,59,143,59)[:2],b(103,100,103,100)[:2]],fill="#86ABA2",outline=INK)


def particles(d, box, t, count, color=TEAL):
    x1,y1,x2,y2=box
    for k in range(count):
        x=x1+(x2-x1)*((k*.618+t*(.13+(k%3)*.04))%1)
        y=y1+(y2-y1)*(.5+.43*math.sin(k*2.399+t*(1+k%3*.3)))
        d.ellipse((x-5,y-5,x+5,y+5),fill=color)


def mechanism_state(spec, t):
    """物理关系与绘制共用状态：水滴在瓶外、电荷守恒、气泡数不代表沸点。"""
    mode = spec["mode"]
    if spec["kind"] == "condensation":
        result = []
        for i,cx in enumerate([190,530]):
            count = 14 if i == 0 else (0 if mode == "cold-warm" else 2)
            drops = [(cx+(-1 if k%2==0 else 1)*73, 533+(k//2)*34) for k in range(count)]
            result.append({"cx":cx,"drops":drops,"cold":i==0 or mode=="humid-dry"})
        return result
    if spec["kind"] == "pressure":
        return [{"cx":cx,"sealed":bool(i),"temperatureHeight":78+52*i,"bubbleCount":5}
                for i,cx in enumerate([190,530])]
    if spec["kind"] == "electrostatic":
        result = []
        for i,y in enumerate([625] if mode=="charges" else [500,785]):
            near = mode=="charges" or i==1
            amount = min(1,max(0,t/1.5)) * (1 if near else .18)
            can_x=500
            positive=[(can_x-55+col*55,y-36+row*72) for row in range(2) for col in range(3)]
            electrons=[]
            for row in range(2):
                for col in range(3):
                    start=can_x-55+col*55
                    electrons.append((start+(can_x+20+col*24-start)*amount,y-12+row*24))
            result.append({"y":y,"canX":can_x,"balloonX":260 if near else 110,
                           "positive":positive,"electrons":electrons,"near":near})
        return result
    raise ValueError("Unknown mechanism")


def charge(d, x, y, symbol, color):
    d.ellipse((x-12,y-12,x+12,y+12),fill=color)
    text(d,(x,y-1),symbol,21,"white","mm")


def mechanism_diagram(d, spec, t):
    kind=spec["kind"]; states=mechanism_state(spec,t)
    if kind=="condensation":
        labels=["冷瓶 / 同样湿度","常温瓶 / 同样湿度"] if spec["mode"]=="cold-warm" else ["冷瓶 / 潮湿空气","冷瓶 / 干燥空气"]
        for i,s in enumerate(states):
            cx=s["cx"]
            d.rounded_rectangle((cx-145,377,cx+145,913),radius=24,fill="white")
            text(d,(cx,419),labels[i],22,INK,"mm")
            # 水蒸气只在瓶外；固体瓶壁与内部饮料不绘成气体粒子。
            for k in range(12 if i==0 or spec["mode"]=="cold-warm" else 3):
                x=cx+(-1 if k%2==0 else 1)*(92+15*math.sin(t+k))
                y=504+(k//2)*45
                d.ellipse((x-3,y-3,x+3,y+3),fill=TEAL)
            d.rounded_rectangle((cx-65,493,cx+65,800),radius=22,fill="#A8CBD0" if s["cold"] else "#D7D4BF",outline=INK,width=4)
            d.rounded_rectangle((cx-70,471,cx+70,499),radius=7,fill=INK)
            for k,(x,y) in enumerate(s["drops"]):
                r=3+3*min(1,max(0,(t-k*.06)/1.5))
                d.ellipse((x-r,y-r,x+r,y+r+3),fill="#479FAC",outline=TEAL)
            text(d,(cx,855),"瓶外凝结" if s["drops"] else "水珠不明显",24,TEAL,"mm")
        text(d,(360,952),"圆点：空气中的水蒸气；水滴：液态水",22,TEAL,"mm")
    elif kind=="pressure":
        for i,s in enumerate(states):
            cx=s["cx"]
            d.rounded_rectangle((cx-145,377,cx+145,930),radius=24,fill="white")
            text(d,(cx,420),"普通开口锅" if i==0 else "高压锅保压",26,INK,"mm")
            d.rounded_rectangle((cx-103,556,cx+75,750),radius=17,fill="#C0D0C9",outline=INK,width=4)
            d.rectangle((cx-94,642,cx+66,737),fill="#79B9C3")
            for k in range(s["bubbleCount"]):
                x=cx-75+k*29; y=729-((t*29+k*17)%77)
                d.ellipse((x-5,y-5,x+5,y+5),outline="white",width=2)
            if s["sealed"]:
                d.rounded_rectangle((cx-110,539,cx+82,559),radius=7,fill=INK)
                d.rectangle((cx-25,523,cx+8,539),fill=ORANGE)
                d.rectangle((cx+45,517,cx+52,539),fill=TEAL)
                text(d,(cx,487),"密封盖 / 调压阀",20,TEAL,"mm")
                particles(d,(cx-82,574,cx+50,618),t,7)
            else:
                flow(d,(cx-12,613),(cx-12,485),t,2,TEAL)
            x=cx+96
            d.rounded_rectangle((x-9,590,x+9,753),radius=8,fill="#DDE5DA")
            d.rectangle((x-6,750-s["temperatureHeight"],x+6,750),fill=ORANGE)
            text(d,(cx,798),"常压沸腾" if i==0 else "较高压力沸腾",22,INK,"mm")
            text(d,(cx,850),"沸点较低" if i==0 else "沸点较高",26,ORANGE,"mm")
        text(d,(360,964),"温度条为定性比较；气泡数量不代表温度",22,TEAL,"mm")
    else:
        for s in states:
            y=s["y"];cx=s["canX"];bx=s["balloonX"]
            d.line((45,y+73,675,y+73),fill=INK,width=4)
            d.ellipse((bx-51,y-73,bx+51,y+48),fill=ORANGE,outline=INK,width=3)
            for k in range(3):charge(d,bx-26+k*25,y-18,"-",INK)
            d.line((bx,y+49,bx-8,y+70),fill=INK,width=2)
            d.rounded_rectangle((cx-89,y-65,cx+89,y+65),radius=22,fill="#D7E5DC",outline=INK,width=4)
            for x,cy in s["positive"]:charge(d,x,cy,"+",ORANGE)
            for x,cy in s["electrons"]:charge(d,x,cy,"-",TEAL)
            text(d,(bx,y-109),"负电气球",23,INK,"mm")
            text(d,(cx,y-109),"同一个金属罐",23,INK,"mm")
            if s["near"]:
                arrow(d,(cx-44,y+105),(cx-131,y+105),ORANGE,5)
                arrow(d,(cx+40,y+105),(cx+72,y+105),TEAL,4)
                text(d,(cx-10,y+144),"近侧吸引强于远侧排斥",20,INK,"mm")
            else:text(d,(cx,y+105),"远处：电荷分离较弱",22,TEAL,"mm")
        if spec["mode"]=="charges":
            text(d,(360,866),"橙色＋：固定正电背景；绿色-：电子",22,TEAL,"mm")
            text(d,(360,909),"电子向远侧移动，罐子总电荷不变",24,INK,"mm")
        else:text(d,(360,980),"上下为距离对比；符号数量与箭头均为定性示意",20,TEAL,"mm")


def diagram(d, spec, t):
    kind=spec["kind"]
    if kind in ["condensation","pressure","electrostatic"]:
        mechanism_diagram(d,spec,t)
    elif kind == "object":
        object_shape(d,spec["object"],360,625,1.28)
        text(d,(360,864),spec["leftLabel"],30,TEAL,"mm")
        text(d,(573,433),"？",83,ORANGE,"mm")
    elif kind in ["compare","particles"]:
        for i,(cx,name,count)in enumerate([(190,spec["leftLabel"],spec["densityLeft"]),(530,spec["rightLabel"],spec["densityRight"]) ]):
            d.rounded_rectangle((cx-145,365,cx+145,879),radius=25,fill="white",outline="#D9E0D2",width=2)
            text(d,(cx,409),name,27,INK,"mm")
            if kind=="compare":
                object_shape(d,spec["object"],cx,595,.73,ORANGE if i==0 else TEAL)
                a,b=((cx-94,785),(cx+94,785)) if spec["direction"]!="right-to-left" else ((cx+94,785),(cx-94,785))
                flow(d,a,b,t,max(1,min(4,count//6+1)),ORANGE if i==0 else TEAL)
            else:
                d.rectangle((cx-113,475,cx-94,774),fill=ORANGE)
                d.rectangle((cx+94,475,cx+113,774),fill="#96B6AB")
                particles(d,(cx-79,491,cx+79,756),t,count,ORANGE if i==0 else TEAL)
                flow(d,(cx-79,817),(cx+79,817),t,max(1,min(4,count//6+1)))
    elif kind == "wetting":
        for i,(cx,name)in enumerate([(190,spec["leftLabel"]),(530,spec["rightLabel"]) ]):
            d.rounded_rectangle((cx-145,382,cx+145,866),radius=25,fill="white")
            text(d,(cx,429),name,28,INK,"mm")
            d.line((cx-110,735,cx+110,735),fill=INK,width=7)
            stretch=(.5+.5*math.sin(t*1.2))*.05
            rx=57 if i==0 else 101+stretch*25
            ry=85 if i==0 else 32
            d.pieslice((cx-rx,735-ry,cx+rx,735+ry),180,360,fill="#75BEC8",outline=TEAL,width=3)
            text(d,(cx,793),"较易聚成滴" if i==0 else "较易铺展",24,TEAL,"mm")
        text(d,(360,923),"润湿形态为定性示意，取决于材料与条件",23,TEAL,"mm")
    elif kind == "layers":
        for k in range(3):
            inset=k*45
            d.rounded_rectangle((153+inset,390+inset,567-inset,832-inset),radius=43-k*8,fill=["#9CBDB6","#DCEDE0","#F5BD85"][k],outline=INK,width=3)
        count=max(2,20-int(min(1,t/2)*18))
        particles(d,(177,472,189,745),t,count)
        particles(d,(531,472,543,745),t,count)
        text(d,(360,883),spec["leftLabel"]+" / "+spec["rightLabel"],27,TEAL,"mm")
    elif kind=="wave":
        for i,(label,passes)in enumerate([(spec["leftLabel"],spec["passLeft"]),(spec["rightLabel"],spec["passRight"]) ]):
            y=485+i*266
            text(d,(70,y-91),label,29)
            d.rounded_rectangle((430,y-60,451,y+60),radius=4,fill=INK)
            for yy in range(y-46,y+47,18):d.rectangle((432,yy,449,yy+5),fill=BG)
            length=540 if passes else 410
            points=[(x,y+math.sin((x-80)/(10 if passes else 26)-t*5)*14)for x in range(80,length,3)]
            d.line(points,fill=TEAL if passes else ORANGE,width=5)
            text(d,(565,y+64),"可通过（示意）" if passes else "明显减弱（示意）",21,TEAL if passes else ORANGE,"mm")
    else:
        # 流程和循环只表示因果/方向；不暗示定量物理轨迹。
        labels=spec.get("cards")or[spec["leftLabel"],spec["message"][:12],spec["rightLabel"]]
        for i,(x,label)in enumerate(zip([142,360,578],labels)):
            d.rounded_rectangle((x-91,530,x+91,702),radius=22,fill=["#F7D3AE","#D8EBDC","#BDDAD3"][i])
            for n,line in enumerate(lines(label,6)):text(d,(x,590+n*35),line,26,INK,"mm")
            if i<2 and kind!="notes":
                a,b=(x+94,616),(x+123,616)
                if spec["direction"]=="right-to-left":a,b=b,a
                flow(d,a,b,t,1)
        if kind=="cycle":
            d.arc((118,710,610,870),0,180,fill=TEAL,width=4)
            # 回程箭头须与主链相反，不能把循环画成两条同向流动。
            a,b=((468,835),(230,835)) if spec["direction"]!="right-to-left" else ((230,835),(468,835))
            flow(d,a,b,t,2,TEAL)


def frame(topic, scene, local, duration, episode, cover=False):
    if scene["diagram"]["kind"] in ("iceSurface", "snowChain", "nightStack"):
        import ice_chain_night
        if cover:
            return ice_chain_night.cover(topic, episode)
        return ice_chain_night.render_frame(topic, scene, local, duration, episode)
    if scene["diagram"]["kind"] in ("heatRecovery", "floorStorage", "magneticHysteresis"):
        import heat_magnet
        if cover:
            return heat_magnet.cover(topic, episode)
        return heat_magnet.render_frame(topic, scene, local, duration, episode)
    if scene["diagram"]["kind"] in ("soundMasking", "crtScan", "plasmaCell"):
        import sound_crt_plasma
        if cover:
            return sound_crt_plasma.cover(topic, episode)
        return sound_crt_plasma.render_frame(topic, scene, local, duration, episode)
    if scene["diagram"]["kind"] in ("rubberHysteresis", "dcMotor", "foilBuoyancy"):
        import rubber_motor_buoyancy
        if cover:
            return rubber_motor_buoyancy.cover(topic, episode)
        return rubber_motor_buoyancy.render_frame(topic, scene, local, duration, episode)
    if scene["diagram"]["kind"] in ("dualMic", "lcdColor", "openBoiling"):
        import mic_rgb_boiling
        if cover:
            return mic_rgb_boiling.cover(topic, episode)
        return mic_rgb_boiling.render_frame(topic, scene, local, duration, episode)
    if scene["diagram"]["kind"] in ("lcdPixel", "earIsolation", "massBalance"):
        import pixel_ear_balance
        if cover:
            return pixel_ear_balance.cover(topic, episode)
        return pixel_ear_balance.render_frame(topic, scene, local, duration, episode)
    if scene["diagram"]["kind"] in ["inductionCooktop","evaporation","leverArm"]:
        import everyday_mechanics
        return everyday_mechanics.cover(topic,episode) if cover else everyday_mechanics.render_frame(topic,scene,local,duration,episode)
    if scene["diagram"]["kind"] in ["moire","thinFilm","bimetal"]:
        import optics_thermostat
        return optics_thermostat.cover(topic,episode) if cover else optics_thermostat.render_frame(topic,scene,local,duration,episode)
    if scene["diagram"]["kind"] in ["noiseCancellation","polarization","induction"]:
        import mechanisms
        return mechanisms.cover(topic,episode) if cover else mechanisms.render_frame(topic,scene,local,duration,episode)
    if scene["diagram"]["kind"]=="convection":
        import convection
        return convection.cover(topic,episode) if cover else convection.render_frame(topic,scene,local,duration,episode)
    im=Image.new("RGB",(W,H),BG);d=ImageDraw.Draw(im)
    d.ellipse((475,-135,900,275),fill="#DCE7D6")
    text(d,(40,40),SERIES,30,INK)
    badge(d,(551,35,680,84),f"第{episode:03}集",size=23)
    if cover:
        d.rounded_rectangle((25,128,695,1152),radius=36,fill=INK)
        headline=topic["coverHeadline"]
        if "，" in headline and len(headline.split("，",1)[0]) <= 9:
            first,second=headline.split("，",1);headlines=[first+"，",second]
        else:
            split=math.ceil(len(headline)/2);headlines=[headline[:split],headline[split:]]
        for i,line in enumerate(headlines):
            text(d,(58,175+i*85),line,65,GOLD if i==0 else "white")
        d.ellipse((69,440,652,1023),fill="#E9E9D7")
        object_shape(d,topic["scenes"][0]["diagram"]["object"],360,740,1.65)
        badge(d,(79,1039,641,1112),topic["object"][:16],fill=ORANGE,size=32)
        text(d,(45,1191),"每天拆懂一个生活原理",30,TEAL)
        text(d,(45,1238),"原理图解",22,INK)
        return im
    text(d,(40,123),scene["title"],39)
    multiline(d,(40,188),scene["diagram"]["message"],size=31,width=20,fill=TEAL)
    diagram(d,scene["diagram"],local)
    if scene["stage"]=="predict"and local>duration-.85:
        progress=(local-duration+.85)/.85
        d.arc((607,929,658,980),-90,-90+360*progress,fill=TEAL,width=5)
        text(d,(360,956),"先想一下，再看答案",26,TEAL,"mm")
    text(d,(360,1017),"结构、粒子与热流均为原理示意，非实拍实验",21,"#73837A","mm")
    cues=scene.get("subtitleCues",[]);spoken=cues[0]["text"]if cues else scene["narration"]
    for cue in cues:
        if local>=cue["startSec"]:spoken=cue["text"]
    d.rounded_rectangle((30,1080,690,1211),radius=24,fill=INK)
    ls=lines(spoken,20)
    for i,line in enumerate(ls):text(d,(360,1141+(i-(len(ls)-1)/2)*41),line,29,"white","mm")
    return im


def probe(path):
    return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","default=nw=1:nk=1",str(path)],text=True))


def stamp(sec):
    ms=round(sec*1000)
    return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02},{ms%1000:03}"


def main(root):
    topic=json.loads((root/"script.json").read_text());episode=topic["episode"]
    clean=lambda value:"".join(ch for ch in unicodedata.normalize("NFKC",value) if not unicodedata.category(ch).startswith(("P","Z")) and not ch.isspace())
    cursor=0;timeline=[]
    for scene in topic["scenes"]:
        speech=probe(root/"assets"/(scene["key"]+".mp3"));pause=.85 if scene["stage"]=="predict"else .3
        duration=math.ceil((speech+pause)*FPS)/FPS
        boundaries=json.loads((root/"assets"/(scene["key"]+"-boundaries.json")).read_text());chars=[]
        for b in boundaries:
            chars.extend((ch,b["offset"]/1e7,(b["offset"]+b["duration"])/1e7)for ch in clean(b["text"]))
        if "".join(c[0]for c in chars)!=clean(scene["narration"]):raise RuntimeError("WORDS_MISMATCH")
        pos=0;cues=[]
        for part in re.findall(r"[^，：。？！、；,.!?;:]+[，：。？！、；,.!?;:]?",scene["narration"]):
            n=len(clean(part))
            if not n:continue
            start,end=chars[pos][1],chars[pos+n-1][2]
            if end>speech+.05:raise RuntimeError("AUDIO_BOUNDARY_INVALID")
            cues.append({"text":part,"startSec":start,"endSec":min(end,speech)});pos+=n
        scene["subtitleCues"]=cues;timeline.append({"key":scene["key"],"startSec":cursor,"durationSec":duration,"speechSec":speech});cursor+=duration
    if cursor<25 or cursor>75:raise RuntimeError("DURATION_OUT_OF_RANGE")
    (root/"render-script.json").write_text(json.dumps(topic,ensure_ascii=False,indent=2)+"\n")
    for scene,timing in zip(topic["scenes"],timeline):
        dest=root/"assets"/(scene["key"]+".mp4")
        cmd=["ffmpeg","-hide_banner","-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{W}x{H}","-r",str(FPS),"-i","pipe:0","-i",str(root/"assets"/(scene["key"]+".mp3")),"-map","0:v","-map","1:a","-c:v","libx264","-preset","fast","-crf","21","-threads","2","-pix_fmt","yuv420p","-c:a","aac","-b:a","128k","-ar","48000","-af","highpass=f=70,acompressor=threshold=0.16:ratio=2:attack=15:release=150,loudnorm=I=-16:TP=-1.5:LRA=7,apad","-t",str(timing["durationSec"]),"-movflags","+faststart",str(dest)]
        with subprocess.Popen(cmd,stdin=subprocess.PIPE)as proc:
            for n in range(round(timing["durationSec"]*FPS)):proc.stdin.write(frame(topic,scene,n/FPS,timing["durationSec"],episode).tobytes())
            proc.stdin.close()
            if proc.wait()!=0:raise RuntimeError("RENDER_FAILED")
        frame(topic,scene,timing["durationSec"]*.6,timing["durationSec"],episode).save(root/"assets"/(scene["key"]+".jpg"),quality=92)
        print(json.dumps({"rendered":scene["key"]}),flush=True)
    concat=root/"assets/concat.txt";concat.write_text("\n".join("file '"+s["key"]+".mp4'"for s in topic["scenes"])+"\n")
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-f","concat","-safe","0","-i",str(concat),"-c","copy","-movflags","+faststart",str(root/"video.mp4")],check=True)
    frame(topic,topic["scenes"][0],0,1,episode,cover=True).save(root/"cover.jpg",quality=96)
    cols=4;rows=math.ceil(len(topic["scenes"])/cols);sheet=Image.new("RGB",(960,rows*427),BG)
    for i,s in enumerate(topic["scenes"]):sheet.paste(Image.open(root/"assets"/(s["key"]+".jpg")).resize((240,427)),((i%4)*240,(i//4)*427))
    sheet.save(root/"storyboard.jpg",quality=92)
    (root/"timeline.json").write_text(json.dumps(timeline,ensure_ascii=False,indent=2)+"\n")
    subs=[]
    for s,t in zip(topic["scenes"],timeline):
        for c in s["subtitleCues"]:subs.append(f"{len(subs)+1}\n{stamp(t['startSec']+c['startSec'])} --> {stamp(t['startSec']+c['endSec'])}\n{c['text']}")
    (root/"subtitles.srt").write_text("\n\n".join(subs)+"\n")
    subprocess.run(["ffmpeg","-hide_banner","-v","error","-i",str(root/"video.mp4"),"-f","null","-"],check=True)
    print(json.dumps({"durationSec":probe(root/"video.mp4"),"decoded":True}),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("root",type=Path);args=parser.parse_args();main(args.root.resolve())
