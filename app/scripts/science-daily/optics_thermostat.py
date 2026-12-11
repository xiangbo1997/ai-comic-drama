"""实际网格遮挡、薄膜反射和双金属温控；原理示意，不是产品拆机或实验测量。"""
import math
from functools import lru_cache
from PIL import Image, ImageDraw, ImageChops, ImageOps
from convection import Painter, PAPER, INK, TEAL, CORAL, BLUE, MUTED, GOLD, ease

MODES={
 'moire':['mesh-window','mesh-guess','mesh-close','mesh-shift','mesh-angle','mesh-limits','mesh-recap'],
 'thinFilm':['bubble','bubble-guess','film-rays','film-phase','film-thickness','film-limits','bubble-recap'],
 'bimetal':['kettle','kettle-guess','steam-path','metal-lengths','strip-bend','kettle-limits','kettle-recap']}
MOVING_MODES={'mesh-window','mesh-shift','mesh-angle','mesh-recap','bubble','film-phase','film-thickness','bubble-recap','kettle','steam-path','metal-lengths','strip-bend','kettle-recap'}

def mesh_layers(t,angle=6,size=460):
    # 每层是不透明细丝与透光空隙；乘法就是两层共同透光，未另画大条纹。
    large=math.ceil(size*1.6);period=max(8,round(size/25));width=max(2,round(period*.42));layers=[]
    for i in range(2):
        im=Image.new('L',(large,large),255);d=ImageDraw.Draw(im)
        shift=round(t*period*.6)if i else 0
        for x in range(-period,large+period,period):
            d.rectangle((x+shift%period,0,x+shift%period+width,large),fill=30)
            d.rectangle((0,x,large,x+width),fill=30)
        if i:im=im.rotate(angle,resample=Image.Resampling.BICUBIC,fillcolor=255)
        off=(large-size)//2;layers.append(im.crop((off,off,off+size,off+size)))
    return layers

def mesh_overlap(t,angle=6,size=460):
    a,b=mesh_layers(t,angle,size);return ImageChops.multiply(a,b)

def paste_mesh(p,x,y,size,t=0,angle=6,layer=None):
    pixels=round(size*p.s)
    gray=mesh_overlap(t,angle,pixels)if layer is None else mesh_layers(t,angle,pixels)[layer]
    colored=ImageOps.colorize(gray,INK,PAPER)
    p.im.paste(colored,(round(x*p.s),round(y*p.s)))
    p.rr((x-4,y-4,x+size+4,y+size+4),None,r=2,outline=TEAL,width=4)

def moire_diagram(p,t,mode):
    if mode=='mesh-close':
        p.text((360,382),'放大：细丝怎样遮住空隙',30,None,'mm')
        # 放大真实叠加图的局部，保持实际遮挡关系。
        a,b=mesh_layers(.4,6,240);over=ImageChops.multiply(a,b)
        for x,img,label in [(52,a,'第一层'),(390,b,'第二层')]:
            img=ImageOps.colorize(img.crop((80,80,140,140)).resize((270,270)),INK,PAPER)
            p.im.paste(img.resize((round(270*p.s),round(270*p.s))),(round(x*p.s),round(450*p.s)))
            p.text((x+135,762),label,28,None,'mm')
        p.arrow((198,802),(302,875),CORAL);p.arrow((530,802),(426,875),BLUE)
        img=ImageOps.colorize(over.crop((80,80,140,140)).resize((150,150)),INK,PAPER)
        p.im.paste(img.resize((round(150*p.s),round(150*p.s))),(round(285*p.s),round(840*p.s)))
        p.text((360,1020),'空隙重合较亮，错开遮挡较暗',27,None,'mm');return
    if mode=='mesh-guess':
        for x,layer,label in [(53,0,'单层'),(391,None,'两层重叠')]:
            paste_mesh(p,x,480,270,0,6,layer);p.text((x+135,807),label,31,None,'mm')
        p.text((360,925),'细网没变粗，大花纹从哪来？',30,None,'mm');return
    if mode=='mesh-angle':
        for x,angle,label in [(50,0,'方向对齐'),(390,7,'略微转动')]:
            paste_mesh(p,x,480,280,t,angle);p.text((x+140,817),label,29,None,'mm')
        p.text((360,929),'只改角度，大尺度花纹也会改变',27,None,'mm');return
    if mode=='mesh-limits':
        paste_mesh(p,140,444,440,.4,4)
        p.text((360,951),'规则重复的图案，叠在一起观察',28,None,'mm')
        p.text((360,1008),'图案、间距与角度会改变花纹',25,MUTED,'mm');return
    if mode=='mesh-shift':
        p.text((360,382),'相同尺度，只移动第二层',30,None,'mm')
        for x,phase,label in [(50,0,'移动前'),(390,.85*ease(t/1.4),'移动后')]:
            paste_mesh(p,x,474,280,phase,4)
            p.text((x+140,811),label,31,None,'mm')
        p.arrow((427,862),(590,862),CORAL,6)
        p.text((360,921),'第二层右移少许 → 大花纹换位置',27,None,'mm')
        p.text((360,994),'两幅均由同一对细网真实叠加生成',25,MUTED,'mm')
        return
    x,y,size=113,438,494
    p.rr((86,397,634,954),'#C3D0C5',r=13)
    paste_mesh(p,x,y,size,t,4)
    if mode=='mesh-shift':
        p.arrow((145,385),(305,385),CORAL,6);p.text((467,383),'只移动第二层',27,None,'mm')
    else:p.text((360,370),'两层纱窗的重叠视图',30,None,'mm')
    p.text((360,1002),'明暗花纹来自实际细网遮挡的叠加',25,None,'mm')

def reflectance(thickness,wavelength,n=1.33):
    # 空气→水膜的反射翻相，水膜→空气不翻相。正入射、两束近似。
    return math.sin(2*math.pi*n*thickness/wavelength)**2

@lru_cache(maxsize=4096)
def film_rgb(thickness):
    # 三波段近似，仅用于定性颜色；没有把RGB当成真实光谱测量。
    return tuple(round(32+218*reflectance(thickness,w))for w in (650,540,450))

@lru_cache(maxsize=96)
def bubble_image(tick,size):
    im=Image.new('RGB',(size,size),PAPER);px=im.load();r=size*.47;c=size/2
    for y in range(size):
        for x in range(size):
            dx=(x-c)/r;dy=(y-c)/r;rr=dx*dx+dy*dy
            if rr<=1:
                thick=80+280*(dy+1)/2+45*math.sin(dx*4+tick*.17)+30*math.sin(dy*8+tick*.11)
                color=film_rgb(round(thick));edge=.58+.42*rr
                px[x,y]=tuple(round(v*edge)for v in color)
    return im

def draw_bubble(p,t,label=True):
    size=round(470*p.s);im=bubble_image(round(t*6)%96,size)
    p.im.paste(im,(round(125*p.s),round(450*p.s)))
    p.ellipse((139,464,581,906),None,outline=BLUE,width=3)
    p.ellipse((222,507,273,535),'#F6EBD1')
    p.line([(165,886),(93,1002),(117,1017),(186,912)],TEAL,9)
    if label:p.text((360,381),'白光下的肥皂泡',31,None,'mm')
    p.text((360,989),'颜色分布随膜厚变化；非实拍',25,MUTED,'mm')

def film_rays(p):
    p.rr((80,607,640,770),'#ACD8D1',r=0)
    p.line([(80,607),(640,607)],TEAL,4);p.line([(80,770),(640,770)],TEAL,4)
    p.text((360,804),'水膜截面 · 厚度已夸张',27,None,'mm')
    # 斜入射时膜内折射角更小，出射反射光互相平行；不画成穿回光源。
    p.arrow((95,408),(260,607),GOLD,6)
    p.arrow((260,607),(425,408),CORAL,6)
    p.arrow((260,607),(347,770),GOLD,5)
    p.arrow((347,770),(434,607),BLUE,5)
    p.arrow((434,607),(599,408),BLUE,6)
    p.text((130,375),'白光入射',26,GOLD,'mm')
    p.text((372,351),'前表面反射',25,CORAL,'mm')
    p.text((576,348),'后表面反射',25,BLUE,'mm')
    p.text((360,890),'两束反射光向同一观察方向传播',27,None,'mm')
    p.text((360,962),'相位差包含额外光程和反射翻相',25,MUTED,'mm')

def thinfilm_diagram(p,t,mode):
    if mode in ['bubble','bubble-recap']:
        draw_bubble(p,t);return
    if mode=='bubble-guess':
        p.text((360,400),'同样的泡液，白光照着',31,None,'mm')
        draw_bubble(p,.7,False)
        p.text((360,1030),'颜色来自哪里？先看反射光',28,TEAL,'mm');return
    if mode=='film-rays':film_rays(p);return
    if mode=='film-phase':
        p.text((360,380),'同一种颜色，两束反射光叠加',28,None,'mm')
        for y,phase,label in [(535,0,'同相：增强'),(815,math.pi,'反相：削弱')]:
            p.text((70,y-93),label,30,None)
            for col,shift,off in [(CORAL,0,-24),(BLUE,phase,24)]:
                pts=[(x,y+off+32*math.sin((x-70)/48-t*2+shift))for x in range(70,652,3)];p.line(pts,col,4)
            value=2*abs(math.cos(phase/2))
            p.rr((110,y+77,610,y+99),'#D4DDD1',r=5)
            if value>.01:p.rr((110,y+77,110+250*value,y+99),TEAL,r=5)
        p.text((360,1008),'不同颜色的叠加结果可以不同',27,None,'mm');return
    if mode=='film-thickness':
        p.text((360,383),'同样白光，改变膜厚',32,None,'mm')
        for cx,thick,label in [(190,165,'较薄'),(530,315,'较厚')]:
            color=film_rgb(thick)
            p.rr((cx-112,468,cx+112,625),color,r=20)
            h=48 if thick==165 else 95
            p.rr((cx-112,735,cx+112,735+h),'#ACD8D1',r=0)
            p.line([(cx-112,735),(cx+112,735)],TEAL,4);p.line([(cx-112,735+h),(cx+112,735+h)],TEAL,4)
            p.text((cx,675),label,32,None,'mm')
        p.text((360,905),'截面厚度改变 → 反射颜色改变',28,None,'mm')
        for x in range(75,646,3):
            p.line([(x,966),(x,1006)],film_rgb(round(70+(x-75)*.6+30*math.sin(t))),3)
        return
    draw_bubble(p,.8)
    p.rr((48,917,672,1040),PAPER,r=14)
    p.text((360,948),'白光、膜厚和观察角度都会影响颜色',26,None,'mm')
    p.text((360,1002),'不承诺某一厚度对应唯一可见颜色',24,MUTED,'mm')

def bimetal_state(heat):
    q=min(1,max(0,heat));return {'length_a':300*(1+.16*q),'length_b':300*(1+.05*q),'tip_y':580+150*q,'contact_closed':q<.7,'heater_on':q<.7,'heat':q}

def kettle(p,cx=305,cy=655,scale=1,hot=True):
    p.rr((cx-137*scale,cy-167*scale,cx+137*scale,cy+151*scale),'#CADBD2',r=42,outline=TEAL,width=4)
    p.rr((cx-119*scale,cy-40*scale,cx+119*scale,cy+125*scale),'#96BFC3',r=25)
    p.rr((cx-108*scale,cy-199*scale,cx+108*scale,cy-164*scale),INK,r=12)
    p.line([(cx+143*scale,cy-124*scale),(cx+202*scale,cy-124*scale),(cx+215*scale,cy+61*scale),(cx+145*scale,cy+61*scale)],INK,14)
    p.line([(cx-129*scale,cy-119*scale),(cx-199*scale,cy-153*scale),(cx-159*scale,cy-39*scale)],TEAL,7)
    p.rr((cx-166*scale,cy+156*scale,cx+166*scale,cy+180*scale),INK,r=10)
    p.line([(cx-80*scale,cy+109*scale),(cx+80*scale,cy+109*scale)],CORAL if hot else MUTED,8)

def strip(p,q,x=122,y=570,length=420,drop=150):
    # 上层甲自由膨胀更多，结合后位于弯曲外侧，片向下层乙弯曲。
    for off,col in [(-7,CORAL),(7,BLUE)]:
        pts=[(x+length*u,y+drop*q*u*u+off)for u in [i/80 for i in range(81)]];p.line(pts,col,12)
    p.rr((x-26,y-38,x+5,y+37),INK,r=3)
    return x+length,y+drop*q

def bimetal_diagram(p,t,mode):
    q=ease((t%5)/3)
    if mode=='metal-lengths':
        p.text((360,380),'同样升温，先看自由伸长',29,None,'mm')
        for y,heat,label in [(495,0,'受热前'),(775,q,'受热后')]:
            state=bimetal_state(heat);p.text((70,y-58),label,28,None)
            for off,key,color,metal in [(0,'length_a',CORAL,'甲'),(68,'length_b',BLUE,'乙')]:
                p.rr((128,y+off,128+state[key]*1.35,y+off+28),color,r=4);p.text((75,y+off+12),metal,28,color,'mm')
        p.text((360,1005),'结合为一片后，伸长差使整片弯曲',27,None,'mm');return
    if mode=='strip-bend':
        state=bimetal_state(q)
        p.text((360,385),'结合在一起：向乙侧弯曲',30,None,'mm')
        tipx,tipy=strip(p,q)
        p.text((216,482),'甲：膨胀较多',28,CORAL,'mm');p.text((216,823),'乙：膨胀较少',28,BLUE,'mm')
        p.line([(tipx,tipy),(583,tipy)],MUTED,6)
        # 机械联动虚线与电路分开；触点随片弯曲打开，不让电流经过蒸汽。
        p.line([(583,tipy),(610,tipy),(610,900)],MUTED,3)
        end=(523,937)if state['contact_closed']else(486,880)
        p.line([(380,937),end],CORAL,7)
        p.ellipse((515,929,531,945),CORAL)
        p.text((360,1022),'触点闭合：加热'if state['contact_closed']else'机械联动断开触点：停止加热',27,None,'mm')
        p.text((360,438),'条片形变原理，非具体温控器形状',24,MUTED,'mm');return
    if mode=='steam-path':
        kettle(p,235,674,.76)
        p.line([(224,517),(410,517),(410,715),(494,715)],BLUE,12)
        for i in range(8):
            u=(t*.15+i/8)%1
            if u<.37:x=224+u/.37*186;y=517
            elif u<.8:x=410;y=517+(u-.37)/.43*198
            else:x=410+(u-.8)/.2*84;y=715
            p.ellipse((x-5,y-5,x+5,y+5),PAPER)
        p.rr((475,663,641,781),'#E8D3B3',r=20,outline=CORAL,width=3)
        p.text((557,703),'温控',29,None,'mm');p.text((557,745),'部件',29,None,'mm')
        p.text((360,386),'蒸汽通道把热量带到温控部件',28,None,'mm')
        p.text((360,951),'蓝线是简化蒸汽通道，不是电线',26,None,'mm')
        p.text((360,1006),'通道位置因型号而异；不作拆机指南',24,MUTED,'mm');return
    if mode=='kettle-guess':
        kettle(p,305,662,1)
        p.text((360,384),'水在壶里，开关怎样知道烧开了？',28,None,'mm')
        p.text((360,980),'先找连接水与温控部件的线索',27,None,'mm');return
    if mode=='kettle-limits':
        kettle(p,305,660,.85)
        p.text((360,386),'本片只讲采用蒸汽温控的电水壶',27,None,'mm')
        p.text((360,931),'实际可能采用突跳片和机械机构',27,None,'mm')
        p.text((360,990),'不同型号不同；不拆机、不改温控',25,MUTED,'mm');return
    state=bimetal_state(q);kettle(p,305,664,.97,state['heater_on'])
    p.text((360,384),'烧开后，壶自己停止加热',31,None,'mm')
    for i in range(4):
        y=470-((t*39+i*22)%93);x=260+14*math.sin(t+i)
        p.line([(x,y+13),(x+9,y),(x+3,y-10)],BLUE,4)
    p.ellipse((497,791,525,819),CORAL if state['heater_on']else MUTED)
    p.text((360,973),'加热中'if state['heater_on']else'温控动作 → 停止加热',29,None,'mm')
    p.text((360,1020),'蒸汽传热 → 双金属形变 → 开关断开',25,MUTED,'mm')

DRAW={'moire':moire_diagram,'thinFilm':thinfilm_diagram,'bimetal':bimetal_diagram}
def render_frame(topic,scene,local,duration,episode,scale=1,draw=None,modes=None):
    draw=DRAW if draw is None else draw;modes=MODES if modes is None else modes
    spec=scene['diagram'];kind=spec['kind'];mode=spec['mode']
    if kind not in modes or mode not in modes[kind]:raise ValueError('不支持的机制镜头')
    p=Painter(scale);p.text((35,32),'这东西，凭什么？',25,MUTED)
    p.text((681,44),f'{episode:03} / 生活物理',20,MUTED,'ra')
    for i,line in enumerate([scene['title'][j:j+13]for j in range(0,len(scene['title']),13)][:2]):p.text((36,121+i*57),line,43)
    message=spec['message']
    for i,line in enumerate([message[j:j+22]for j in range(0,len(message),22)][:2]):p.text((37,250+i*36),line,26,TEAL)
    draw[kind](p,local,mode)
    p.text((360,1065),'定性原理示意 · 非实拍、非产品拆机',20,MUTED,'mm')
    cues=scene.get('subtitleCues',[]);spoken=scene.get('narration','')if not cues else''
    for cue in cues:
        if cue['startSec']<=local:spoken=cue['text']
    p.rr((28,1110,692,1231),INK,r=22)
    lines=[spoken[j:j+19]for j in range(0,len(spoken),19)]
    for i,line in enumerate(lines):p.text((360,1164+(i-(len(lines)-1)/2)*38),line,29,PAPER,'mm')
    return p.im

def cover(topic,episode,scale=1,draw=None,modes=None,split_at_comma=False):
    draw=DRAW if draw is None else draw;modes=MODES if modes is None else modes
    p=Painter(scale);p.text((38,35),'这东西，凭什么？',29,MUTED);p.badge(537,28,f'第{episode:03}集',size=25)
    headline=topic['coverHeadline'];n=math.ceil(len(headline)/2)
    lines = [headline[:n], headline[n:]]
    first, comma, second = headline.partition('，')
    if split_at_comma and comma and 1 <= len(first) <= 8 and 1 <= len(second) <= 8:
        lines = [first + comma, second]
    for i,line in enumerate(lines):p.text((40,151+i*88),line,65,CORAL if i else INK)
    kind=topic['scenes'][0]['diagram']['kind'];draw[kind](p,2,modes[kind][0])
    p.rr((28,1040,692,1210),INK,r=26)
    p.text((360,1098),topic['object'],35,PAPER,'mm');p.text((360,1161),'每天拆懂一个生活原理',25,'#B5CDC3','mm')
    return p.im
