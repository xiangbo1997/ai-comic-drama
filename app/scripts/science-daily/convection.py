"""生活科普对流图：用连续流动、等质量膨胀和分景说明机制，非数值模拟。"""
from functools import lru_cache
import math
from PIL import Image, ImageDraw, ImageFont

PAPER='#F4EFE5';INK='#153D3E';TEAL='#1E8B81';CORAL='#EF8055';BLUE='#5BA6BF';MUTED='#6D8580';GOLD='#E2B562'
FONT='/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'
MODES=['heat-start','guess-rise','density-change','warm-rise','cool-sink','water-loop','free-water','heat-transfer']

def ease(t):
    t=min(1,max(0,t));return t*t*(3-2*t)

def mix(a,b,t):
    def rgb(c):return tuple(int(c[j:j+2],16)for j in [1,3,5])
    return tuple(round(x+(y-x)*t)for x,y in zip(rgb(a),rgb(b)))

def stream_point(u,side):
    angle=u*math.tau
    return 360+side*(115-115*math.cos(angle)),670-170*math.sin(angle)

def density_state(t):
    amount=ease(t/2)
    result=[]
    for i,cx in enumerate([196,524]):
        w,h=148+36*amount*i,174+40*amount*i
        markers=[(cx+(col-1)*w*.22,650+(row-1)*h*.22)for row in range(3)for col in range(3)]
        result.append({'cx':cx,'width':w,'height':h,'markers':markers})
    return result

@lru_cache(maxsize=64)
def font(size):return ImageFont.truetype(FONT,size)

class Painter:
    def __init__(self,scale=1,dark=False):
        self.s=scale;self.dark=dark;self.bg=INK if dark else PAPER;self.fg=PAPER if dark else INK
        self.im=Image.new('RGB',(round(720*scale),round(1280*scale)),self.bg);self.d=ImageDraw.Draw(self.im)
    def box(self,b):return tuple(round(v*self.s)for v in b)
    def rr(self,b,fill,r=18,outline=None,width=1):self.d.rounded_rectangle(self.box(b),radius=round(r*self.s),fill=fill,outline=outline,width=max(1,round(width*self.s)))
    def ellipse(self,b,fill,outline=None,width=1):self.d.ellipse(self.box(b),fill=fill,outline=outline,width=max(1,round(width*self.s)))
    def line(self,pts,fill,width=3):self.d.line([(round(x*self.s),round(y*self.s))for x,y in pts],fill=fill,width=max(1,round(width*self.s)),joint='curve')
    def text(self,pos,s,size=30,fill=None,anchor=None):self.d.text(tuple(round(v*self.s)for v in pos),s,font=font(round(size*self.s)),fill=fill or self.fg,anchor=anchor)
    def badge(self,x,y,s,fill=None,color=None,size=23):
        f=font(round(size*self.s));w=self.d.textlength(s,font=f)/self.s+28
        self.rr((x,y,x+w,y+43),fill or ('#2D5353'if self.dark else'#E2E9DF'),r=13);self.text((x+14,y+6),s,size,color or self.fg)
    def arrow(self,a,b,color,width=5):
        self.line([a,b],color,width);angle=math.atan2(b[1]-a[1],b[0]-a[0]);pts=[b,(b[0]-13*math.cos(angle-.48),b[1]-13*math.sin(angle-.48)),(b[0]-13*math.cos(angle+.48),b[1]-13*math.sin(angle+.48))]
        self.d.polygon([tuple(round(v*self.s)for v in p)for p in pts],fill=color)


def draw_pot(p,t,mode,focus=None):
    # 有边界的开口锅剖面：示踪轨迹始终在水内，没有把对流点画成气泡。
    p.ellipse((47,875,675,942),'#102F30'if p.dark else'#D9DFD3')
    p.rr((70,567,129,633),'#6B8C86',r=16);p.rr((591,567,650,633),'#6B8C86',r=16)
    p.rr((101,424,619,888),'#89A29B',r=48,outline='#A5BBB2',width=3)
    p.rr((111,432,609,876),'#D6DFD5',r=40)
    p.rr((123,445,597,858),'#2F6670',r=30)
    # 温色在锅底，冷色在上方；无标尺，颜色不当作实测温度。
    for j in range(32):
        y=480+j*11.1;c=mix('#76BBC7','#3C8E9A',j/31)
        p.rr((125,y,595,min(852,y+14)),c,r=0)
    p.rr((125,809,595,853),'#4E9AA1',r=20)
    p.rr((107,424,613,477),p.bg,r=0)
    wave=[(126+x,481+2*math.sin(x/40+t*1.7))for x in range(0,470,4)]
    p.line(wave,'#C8E8DE',4)
    # 底部加热的暖色晕染；不画蒸汽和沸腾气泡。
    for j in range(17):
        y=828-j*15;w=160-j*5.3
        p.ellipse((360-w/2,y-14,360+w/2,y+18),mix('#57A0A5','#DBA17F',(1-j/22)*.48))
    if mode!='guess-rise':
        for side in [-1,1]:
            curve=[stream_point(j/100,side)for j in range(101)]
            p.line(curve,'#8DC8CB',2)
            for k in range(11):
                u=(t*.095+k/11)%1;x,y=stream_point(u,side)
                color=mix(CORAL,BLUE,ease((1-math.cos(math.tau*u))*.5))
                radius=6.5+(1 if focus=='warm'and math.cos(math.tau*u)>.4 else 0)
                p.ellipse((x-radius,y-radius,x+radius,y+radius),color)
            for u in [.04,.28,.52,.77]:
                aa=stream_point(u,side);bb=stream_point(u+.027,side);p.arrow(aa,bb,CORAL if u<.2 else BLUE if .4<u<.7 else TEAL,3)
    else:
        # 预测镜只显示被加热的水团，不预先播放上升答案。
        p.ellipse((322,769,398,830),CORAL)
        p.text((360,800),'？',42,PAPER,'mm')
    for k,x in enumerate(range(259,454,34)):
        h=23+7*math.sin(t*3+k);p.rr((x,906,x+17,906+h),CORAL,r=8)
    p.text((360,972),'从下方加热',26,CORAL,'mm')
    if focus=='warm':
        x,y=stream_point((t*.095)% .28,-1);p.ellipse((x-30,y-30,x+30,y+30),None,outline=CORAL,width=3)
        p.badge(241,358,'较热的水：上升',color=CORAL)
    elif focus=='cold':
        x,y=stream_point(.5+(t*.095)% .22,-1);p.ellipse((x-30,y-30,x+30,y+30),None,outline=BLUE,width=3)
        p.badge(45,358,'较冷的水：下沉',color=BLUE)
    if mode in ['water-loop','heat-transfer']:
        p.badge(250,353,'受热上升',color=CORAL)
        p.badge(41,353,'下沉补位',color=BLUE)
    if mode=='free-water':
        for i,s in enumerate(['常温以上','能自由流动','从下方加热']):
            if t>i*.5:p.badge(43+i*222,1001,s,size=21)
    elif mode=='guess-rise':
        p.badge(64,1000,'会上升？',color=CORAL,size=28);p.badge(463,1000,'会下沉？',color=BLUE,size=28)
    else:p.text((360,1025),'流动示踪点 ≠ 沸腾气泡',22,'#AAC6BE'if p.dark else MUTED,'mm')


def draw_density(p,t):
    p.text((360,383),'同样多的水',35,None,'mm')
    states=density_state(t)
    for i,s in enumerate(states):
        cx=s['cx'];w=s['width'];h=s['height'];col=BLUE if i==0 else CORAL
        p.rr((cx-w/2-10,650-h/2-10,cx+w/2+10,650+h/2+10),'#244E50',r=35,outline='#789F98',width=2)
        p.rr((cx-w/2,650-h/2,cx+w/2,650+h/2),col,r=29)
        for x,y in s['markers']:p.ellipse((x-7,y-7,x+7,y+7),'#F9EFDC')
        p.text((cx,824),'受热前'if i==0 else'受热后',29,None,'mm')
        p.text((cx,872),'占据空间较小'if i==0 else'膨胀，占据空间更大',22,'#B9D2C8','mm')
    p.arrow((316,648),(398,648),GOLD,5)
    p.badge(254,936,'密度变小',fill=CORAL,color=INK,size=35)
    p.text((360,1026),'同量水的体积变化已夸张，仅作定性说明',21,'#AAC6BE','mm')


def draw_rise(p,t):
    # 特写只保留相关水域，用一团等量水的膨胀与上移对应旁白。
    p.rr((82,377,638,973),'#23595E',r=38)
    for k in range(9):
        y=414+k*62;p.line([(114,y),(606,y)],'#2F686C',2)
    progress=ease(min(t/3,1));cx=360;cy=805-258*progress;r=65+14*ease(t/1.5)
    p.line([(cx,820),(cx,530)],'#87B6B0',2)
    p.ellipse((cx-r,cy-r,cx+r,cy+r),CORAL,outline='#F8C39D',width=3)
    for yy in [-1,0,1]:
        for xx in [-1,0,1]:p.ellipse((cx+xx*r*.42-6,cy+yy*r*.42-6,cx+xx*r*.42+6,cy+yy*r*.42+6),PAPER)
    p.arrow((507,785),(507,602),CORAL,7)
    p.text((544,690),'上',31,CORAL,'mm');p.text((544,731),'升',31,CORAL,'mm')
    p.badge(111,412,'周围较冷的水',color=BLUE,size=22)
    p.badge(230,1000,'浮力使较热水上移',color=CORAL,size=26)


def draw_sink(p,t):
    draw_pot(p,t,'cool-sink',focus='cold')
    p.badge(325,1000,'下沉补位，再次受热',color=BLUE,size=23)


def render_frame(topic,scene,local,duration,episode,scale=1):
    mode=scene['diagram']['mode']
    if mode not in MODES:raise ValueError('不支持的对流镜头')
    dark=mode in ['density-change','warm-rise','water-loop']
    p=Painter(scale,dark)
    # 系列信息收小，主体图与关键解释占据视觉中心。
    p.text((38,34),'这东西，凭什么？',25,'#AAC6BE'if dark else MUTED)
    p.text((678,45),f'{episode:03} / 生活物理',20,'#AAC6BE'if dark else MUTED,'ra')
    heads={
        'heat-start':['水还没开','热已经在走'],
        'guess-rise':['这一小团水','会上升，还是下沉？'],
        'density-change':['受热膨胀','同样多的水，空间更大'],
        'warm-rise':['密度变小','较热的水向上走'],
        'cool-sink':['冷水下沉','补上空出的位置'],
        'water-loop':['水在流动','也在搬运能量'],
        'free-water':['自然对流','要看清它的条件'],
        'heat-transfer':['不用等水烧开','热量已经被带走']}
    for i,line in enumerate(heads[mode]):p.text((39,125+i*71),line,51 if i==0 else 43,CORAL if i==0 and mode in ['heat-start','heat-transfer']else None)
    if mode=='density-change':draw_density(p,local)
    elif mode=='warm-rise':draw_rise(p,local)
    elif mode=='cool-sink':draw_sink(p,local)
    else:draw_pot(p,local,mode)
    p.text((360,1071),'定性原理示意 · 非实拍、非数值模拟',19,'#AAC6BE'if dark else MUTED,'mm')
    cues=scene.get('subtitleCues',[])
    spoken=scene['narration']
    if cues:
        spoken=''
        for cue in cues:
            if cue['startSec']<=local:spoken=cue['text']
    p.rr((28,1111,692,1221),PAPER if dark else INK,r=22)
    ls=[spoken[i:i+20]for i in range(0,len(spoken),20)]
    for i,line in enumerate(ls):p.text((360,1161+(i-(len(ls)-1)/2)*38),line,29,INK if dark else PAPER,'mm')
    progress=(MODES.index(mode)+min(1,local/max(duration,.01)))/len(MODES)
    p.rr((40,1253,680,1257),'#355955'if dark else'#D8E1D5',r=2);p.rr((40,1253,max(41,40+640*progress),1257),CORAL,r=2)
    return p.im


def cover(topic,episode,scale=1):
    p=Painter(scale,False)
    p.text((39,38),'这东西，凭什么？',29,MUTED);p.badge(537,29,f'第{episode:03}集',size=25)
    p.text((40,153),'水还没开',78,INK);p.text((40,246),'热先跑了？',78,CORAL)
    draw_pot(p,2,'water-loop')
    p.rr((28,1010,692,1215),INK,r=27)
    p.text((360,1069),'一锅水，看懂自然对流',33,PAPER,'mm');p.text((360,1140),'每天拆懂一个生活原理',25,'#B5CDC3','mm')
    return p.im
