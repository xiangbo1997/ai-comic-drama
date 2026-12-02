"""声压叠加、偏振投影与两线圈感应。符号为定性模型，不表示实测性能。"""
import math
from convection import Painter, PAPER, INK, TEAL, CORAL, BLUE, MUTED, GOLD

MODES={
 'noiseCancellation':['headphones','guess-noise','noise-sample','anti-phase','pressure-sum','noise-limits','noise-recap'],
 'polarization':['screen','guess-angle','light-axis','projection','rotate-filter','polar-limits','polar-recap'],
 'induction':['toothbrush','guess-shell','two-coils','changing-field','induced-current','charge-limits','charge-recap']}

def noise_state(x,t,gain=.78):
    noise=math.sin(x-t*2.1)
    anti=-gain*noise
    return {'noise':noise,'anti':anti,'residual':noise+anti}

def polarization_state(angle):
    amplitude=math.cos(math.radians(angle))
    return {'angle':angle,'amplitude':amplitude,'intensity':amplitude**2}

def induction_state(phase,static=False):
    return {'flux':math.sin(phase),'emf':0 if static else -math.cos(phase)}

def waveform(p,box,t,component,color,gain=.78,irregular=False):
    x1,y1,x2,y2=box;cy=(y1+y2)/2;am=(y2-y1)*.39
    p.line([(x1,cy),(x2,cy)],MUTED,1)
    points=[]
    for x in range(int(x1),int(x2)+1,3):
        phase=(x-x1)/(x2-x1)*math.tau*2
        state=noise_state(phase,t,gain)
        value=state[component]
        if irregular:value=.42*math.sin(phase*3.1-t*3)+.23*math.sin(phase*7.7+t)
        points.append((x,cy-am*value))
    p.line(points,color,5)

def headphone(p,cx,cy,scale=1):
    # 耳罩中的扬声器与麦克风只作功能位置示意，非真实型号拆机。
    for a in range(0,181,3):
        x=cx+110*scale*math.cos(math.radians(a));y=cy-100*scale*math.sin(math.radians(a))
        p.ellipse((x-8*scale,y-8*scale,x+8*scale,y+8*scale),TEAL)
    p.rr((cx-133*scale,cy-12*scale,cx-91*scale,cy+100*scale),INK,r=18)
    p.rr((cx+91*scale,cy-12*scale,cx+133*scale,cy+100*scale),INK,r=18)
    p.ellipse((cx-79*scale,cy-36*scale,cx+79*scale,cy+135*scale),'#D7B28F')
    p.rr((cx-65*scale,cy+24*scale,cx+65*scale,cy+110*scale),PAPER,r=22)

def noise_diagram(p,t,mode):
    if mode in ['headphones','guess-noise','noise-recap']:
        headphone(p,360,515 if mode=='noise-recap'else 548,1.05 if mode=='noise-recap'else 1.35)
        p.badge(49,346,'车厢低频轰鸣',color=CORAL)
        waveform(p,(65,781,655,905),t,'noise' if mode=='guess-noise' else'residual',CORAL if mode=='guess-noise'else TEAL)
        p.text((360,956),'耳边声压：开降噪后减弱'if mode!='guess-noise'else'耳机做了什么？',27,None,'mm')
        p.text((360,1001),'耳罩隔音与主动抵消，可同时存在',22,MUTED,'mm')
    elif mode=='noise-sample':
        headphone(p,176,574,.74)
        p.ellipse((238,604,260,626),CORAL);p.text((253,666),'麦克风',23,CORAL,'mm')
        p.arrow((280,607),(391,607),CORAL)
        p.rr((405,512,660,710),'#E4EBE0',r=26)
        p.text((531,551),'采样与控制电路',25,None,'mm')
        waveform(p,(425,580,638,671),t,'noise',CORAL)
        p.arrow((526,741),(526,810),TEAL)
        p.text((360,886),'测到噪声，计算抵消信号',31,None,'mm')
        p.text((360,957),'不需要把音乐音量越调越大',25,MUTED,'mm')
    elif mode=='noise-limits':
        for y,label,irregular in [(455,'持续、低频：较易跟踪',False),(742,'突变、复杂声音：更难',True)]:
            p.text((62,y-72),label,29,None)
            waveform(p,(67,y-28,649,y+85),t,'residual',TEAL if not irregular else CORAL,irregular=irregular)
        p.text((360,972),'示意，不表示具体耳机的降噪率',24,MUTED,'mm')
    else:
        labels=[('noise','原噪声',CORAL),('anti','反相信号',BLUE),('residual','耳边叠加后',TEAL)]
        for i,(component,label,color) in enumerate(labels):
            y=411+i*193
            p.text((58,y-34),label,29,color)
            waveform(p,(60,y+8,660,y+126),t,component,color)
        if mode=='anti-phase':p.badge(212,1005,'峰对谷，谷对峰',size=25)
        else:p.text((360,1009),'同一听音位置的声压相加；并非全空间静音',21,MUTED,'mm')

def filter_disk(p,cx,cy,angle,bright=1,r=100):
    gray=round(27+210*bright);p.ellipse((cx-r,cy-r,cx+r,cy+r),(gray,gray,min(255,gray+5)),outline=TEAL,width=5)
    a=math.radians(angle);dx=math.sin(a)*r*.77;dy=-math.cos(a)*r*.77
    p.line([(cx-dx,cy-dy),(cx+dx,cy+dy)],CORAL,7)
    p.text((cx,cy+r+36),'透光轴方向',21,MUTED,'mm')

def polar_diagram(p,t,mode):
    angle=45*(1-math.cos(t*.8));s=polarization_state(angle)
    if mode=='polar-recap':
        for cx,a,label in [(192,0,'对齐'),(528,90,'交叉')]:
            filter_disk(p,cx,630,a,polarization_state(a)['intensity'],r=116)
            p.text((cx,424),label,34,None,'mm')
        p.text((360,934),'角度改变了透光，不是屏幕坏了',28,None,'mm')
        return
    if mode=='guess-angle':
        p.text((360,396),'屏幕不变，镜片在转',30,None,'mm')
        filter_disk(p,360,647,angle,s['intensity'],r=182)
        p.arrow((580,508),(616,574),CORAL,5)
        p.text((360,945),'只改变镜片朝向，观察明暗',28,None,'mm')
        p.text((360,1003),'接下来拆开看：光的方向',24,MUTED,'mm')
        return
    if mode in ['screen','polar-recap']:
        p.rr((90,384,630,887),'#476D6A',r=27);p.rr((106,404,614,862),'#E4F0E8',r=15)
        for i in range(5):p.rr((125,440+i*68,592,478+i*68),'#94C7C3'if i%2 else'#C6DBD0',r=8)
        filter_disk(p,360,634,angle,s['intensity'],r=152)
        p.text((360,945),'转动偏光镜，屏幕明暗改变',28,None,'mm')
        p.text((360,995),'示意的是偏振方向，不是屏幕调光',22,MUTED,'mm')
    elif mode=='light-axis':
        p.arrow((80,489),(634,489),TEAL,7);p.text((360,447),'光的传播方向 →',28,None,'mm')
        p.line([(360,589),(360,824)],CORAL,6)
        p.arrow((360,680),(360,601),CORAL);p.arrow((360,735),(360,816),CORAL)
        p.text((360,883),'电场沿这一方向振动',30,CORAL,'mm')
        p.text((360,960),'振动方向与传播方向相互垂直',25,None,'mm')
        p.ellipse((349,699-8*math.sin(t*2),371,721-8*math.sin(t*2)),GOLD)
    elif mode=='rotate-filter':
        p.text((360,382),'同一入射偏振，三种夹角',30,None,'mm')
        for cx,a,label in [(135,0,'平行 0°'),(360,45,'倾斜 45°'),(585,90,'垂直 90°')]:
            state=polarization_state(a)
            filter_disk(p,cx,586,a,state['intensity'],r=85)
            p.text((cx,443),label,24,None,'mm')
            if state['amplitude']>.001:p.rr((cx-8,817-85*state['amplitude'],cx+8,817),BLUE,r=4)
            else:p.text((cx,801),'0',25,BLUE,'mm')
        p.text((360,855),'蓝条：透过的轴向分量大小',25,BLUE,'mm')
        p.rr((105,899,615,939),'#D1DBD0',r=9)
        p.rr((105,899,106+509*s['intensity'],939),TEAL,r=9)
        p.text((360,987),'转动时，透过亮度持续改变',27,None,'mm')
    elif mode=='projection':
        angle=45;s=polarization_state(angle)
        filter_disk(p,360,587,angle,s['intensity'],r=163)
        a=math.radians(angle);dx=math.sin(a)*140*s['amplitude'];dy=-math.cos(a)*140*s['amplitude']
        p.arrow((360,587),(360,447),GOLD,6)
        p.arrow((360,587),(360+dx,587+dy),BLUE,7)
        p.line([(360,447),(360+dx,587+dy)],MUTED,2)
        p.text((360,382),'竖直入射电场 → 沿轴投影',27,None,'mm')
        p.text((360,827),'蓝箭头：沿透光轴的分量',25,BLUE,'mm')
        p.rr((105,899,615,939),'#D1DBD0',r=9)
        p.rr((105,899,106+509*s['intensity'],939),TEAL,r=9)
        p.text((360,987),'方向越接近垂直，透过的光越弱',25,None,'mm')
    else:
        for cx,a,label in [(192,0,'方向平行'),(528,90,'方向垂直')]:
            filter_disk(p,cx,608,a,polarization_state(a)['intensity'],r=117)
            p.text((cx,418),label,32,None,'mm')
        p.text((360,875),'理想偏振片：右侧透光接近零',27,None,'mm')
        p.text((360,944),'真实材料会漏光，效果因屏幕与镜片而异',23,MUTED,'mm')

def coil(p,cx,cy,color,scale=1):
    for k in range(7):
        y=cy+(k-3)*12*scale
        p.ellipse((cx-62*scale,y-14*scale,cx+62*scale,y+14*scale),None,outline=color,width=4)

def brush(p,cx,cy,scale=1):
    p.rr((cx-57*scale,cy-150*scale,cx+57*scale,cy+149*scale),'#DAE4D9',r=28,outline=INK,width=3)
    p.rr((cx-17*scale,cy-238*scale,cx+17*scale,cy-150*scale),TEAL,r=10)
    p.rr((cx-31*scale,cy-298*scale,cx+31*scale,cy-232*scale),PAPER,r=8,outline=TEAL,width=3)
    for y in range(-290,-240,10):p.line([(cx-23*scale,cy+y*scale),(cx+23*scale,cy+y*scale)],TEAL,3)
    p.rr((cx-100*scale,cy+157*scale,cx+100*scale,cy+211*scale),INK,r=18)

def induction_diagram(p,t,mode):
    s=induction_state(t*2)
    if mode=='changing-field':
        p.text((360,386),'先看：两个线圈之间',32,None,'mm')
        p.rr((165,424,555,549),'#D7E4DA',r=25,outline=TEAL,width=3)
        coil(p,360,480,BLUE,1.35)
        p.text((360,575),'牙刷接收线圈',28,None,'mm')
        p.rr((130,618,590,651),'#8EAAA2',r=8)
        p.text((360,634),'绝缘外壳',28,PAPER,'mm')
        p.rr((125,738,595,909),'#DCE3D7',r=25,outline=INK,width=3)
        coil(p,360,810,CORAL,1.4)
        for offset in [-80,110]:
            curve=[(360+offset*math.cos(j*math.tau/100),646+196*math.sin(j*math.tau/100))for j in range(101)]
            p.line(curve,TEAL if s['flux']>=0 else BLUE,3+round(3*abs(s['flux'])))
        p.text((360,970),'底座交变电流 → 变化磁场',29,None,'mm')
        p.text((360,1022),'磁场线示意，不是电子的路线',24,MUTED,'mm')
        return
    if mode=='induced-current':
        p.text((360,373),'再看：牙刷内部的充电路径',30,None,'mm')
        p.rr((185,412,535,1025),'#D7E4DA',r=30,outline=TEAL,width=3)
        p.rr((278,441,442,526),'#ABCBB7',r=14,outline=INK,width=3)
        p.text((360,482),'电池',34,None,'mm')
        p.rr((235,621,485,715),'#ABCBB7',r=16,outline=INK,width=3)
        p.text((360,651),'整流与控制',30,None,'mm')
        p.text((360,690),'充电电路',28,None,'mm')
        coil(p,360,888,BLUE,1.4)
        p.text((360,997),'接收线圈',28,None,'mm')
        p.line([(273,838),(211,838),(211,667),(235,667)],BLUE,4)
        p.line([(447,938),(511,938),(511,667),(485,667)],BLUE,4)
        p.line([(315,621),(315,526)],TEAL,4);p.line([(405,621),(405,526)],TEAL,4)
        # 高亮依次强调真实部件，不画电荷跨越塑料；固定箭头表示能量送入电池。
        for i,(x,y)in enumerate([(360,886),(360,665),(360,482)]):
            if int(t*1.4)%3==i:p.ellipse((x-112,y-55,x+112,y+55),None,outline=CORAL,width=4)
        p.arrow((572,606),(572,489),TEAL,6)
        p.text((574,766),'能量',25,INK,'mm');p.text((574,803),'送入电池',25,INK,'mm')
        return
    if mode=='charge-limits':
        brush(p,360,710,.88)
        p.ellipse((223,806,497,938),None,outline=CORAL,width=5)
        p.text((360,385),'使用匹配的底座',33,None,'mm')
        p.text((360,982),'外形相似，不代表型号通用',28,None,'mm')
        p.ellipse((347,715,373,741),TEAL if math.sin(t*2)>0 else GOLD)
        return
    if mode=='guess-shell':
        p.text((360,386),'放大充电接触面',34,None,'mm')
        p.rr((150,448,570,673),'#D7E4DA',r=40,outline=TEAL,width=4)
        p.rr((100,742,620,903),'#DCE3D7',r=28,outline=INK,width=4)
        p.rr((144,655,576,681),'#8EAAA2',r=8)
        p.rr((108,737,612,761),'#8EAAA2',r=8)
        p.text((360,548),'牙刷底部',32,None,'mm')
        p.text((360,825),'底座外壳',32,None,'mm')
        p.text((360,711),'没有金属插头',26,CORAL,'mm')
        p.text((360,962),'外壳隔着，内部如何传能？',29,None,'mm')
        return
    if mode in ['toothbrush','charge-recap']:
        brush(p,360,676,.9 if mode=='charge-recap'else 1.08)
        p.badge(72,348,'密封外壳，没有外露充电口',size=25)
        p.arrow((512,836),(512,660),CORAL,6)
        p.text((360,984),'底座 → 牙刷：传递能量',29,None,'mm')
        p.ellipse((348,722,372,746),TEAL if math.sin(t*2)>0 else GOLD)
    else:
        # 两个电路不接线，外壳隔在中间。符号不代表电子穿过塑料。
        p.rr((180,366,540,700),'#D7E4DA',r=34,outline=TEAL,width=3)
        p.text((360,397),'牙刷内部',30,None,'mm')
        p.rr((306,425,414,480),'#ABCBB7',r=10,outline=INK,width=2)
        p.text((360,453),'电池',28,None,'mm')
        p.rr((255,504,465,552),'#ABCBB7',r=8,outline=INK,width=2)
        p.text((360,528),'充电电路',28,INK,'mm')
        p.line([(340,480),(340,504)],BLUE,3);p.line([(380,480),(380,504)],BLUE,3)
        coil(p,360,620,BLUE)
        p.line([(298,584),(225,584),(225,528),(255,528)],BLUE,3)
        p.line([(422,656),(495,656),(495,528),(465,528)],BLUE,3)
        p.rr((108,764,612,951),'#DCE3D7',r=30,outline=INK,width=3)
        p.text((360,920),'充电底座',30,None,'mm')
        coil(p,360,830,CORAL)
        p.line([(298,794),(223,794),(223,814)],CORAL,3)
        p.line([(422,866),(223,866),(223,846)],CORAL,3)
        p.ellipse((207,814,239,846),None,outline=CORAL,width=3)
        p.text((222,828),'~',21,CORAL,'mm')
        p.rr((142,711,578,744),'#8EAAA2',r=8)
        p.text((360,727),'绝缘外壳',28,PAPER,'mm')
        if mode in ['changing-field','induced-current','charge-limits']:
            for offset in [-89,89]:
                curve=[(360+offset*math.cos(j*math.tau/100),723+148*math.sin(j*math.tau/100)) for j in range(101)]
                p.line(curve,TEAL if s['flux']>=0 else BLUE,2+round(3*abs(s['flux'])))
            p.text((360,985),'电流与磁场随时间变化',28,None,'mm')
        else:
            p.text((360,985),'两个线圈靠近，无导线相连',28,None,'mm')
            p.ellipse((626,765+15*math.sin(t),642,781+15*math.sin(t)),CORAL)
        if mode=='induced-current':
            p.arrow((570,633),(570,556),TEAL,6)
            p.text((580,477),'感应电压',28,INK,'mm')
            p.text((580,515),'经电路充电',28,None,'mm')
        if mode=='charge-limits':p.text((360,1025),'图为简化示意；底座型号须匹配',24,MUTED,'mm')
        else:p.text((360,1025),'磁场线是示意，电荷不跨过外壳',23,MUTED,'mm')

def render_frame(topic,scene,local,duration,episode,scale=1):
    kind=scene['diagram']['kind'];mode=scene['diagram']['mode']
    if kind not in MODES or mode not in MODES[kind]:raise ValueError('不支持的机制镜头')
    p=Painter(scale)
    p.text((35,32),'这东西，凭什么？',25,MUTED)
    p.text((681,44),f'{episode:03} / 生活物理',20,MUTED,'ra')
    title=scene['title'];message=scene['diagram']['message']
    for i,line in enumerate([title[j:j+13]for j in range(0,len(title),13)][:2]):p.text((36,121+i*57),line,43,None)
    for i,line in enumerate([message[j:j+22]for j in range(0,len(message),22)][:2]):p.text((37,250+i*36),line,26,TEAL)
    if kind=='noiseCancellation':noise_diagram(p,local,mode)
    elif kind=='polarization':polar_diagram(p,local,mode)
    else:induction_diagram(p,local,mode)
    p.text((360,1060),'定性原理示意 · 非实拍、非性能测试',20,MUTED,'mm')
    cues=scene.get('subtitleCues',[]);spoken=scene.get('narration','') if not cues else ''
    for cue in cues:
        if cue['startSec']<=local:spoken=cue['text']
    p.rr((28,1110,692,1231),PAPER if p.dark else INK,r=22)
    ls=[spoken[j:j+19]for j in range(0,len(spoken),19)]
    for i,line in enumerate(ls):p.text((360,1164+(i-(len(ls)-1)/2)*38),line,29,INK if p.dark else PAPER,'mm')
    return p.im

def cover(topic,episode,scale=1):
    scene=topic['scenes'][0];p=Painter(scale)
    p.text((38,35),'这东西，凭什么？',29,MUTED)
    p.badge(537,28,f'第{episode:03}集',size=25)
    headline=topic['coverHeadline'];n=math.ceil(len(headline)/2)
    for i,line in enumerate([headline[:n],headline[n:]]):p.text((40,151+i*88),line,65,CORAL if i else INK)
    kind=scene['diagram']['kind']
    if kind=='noiseCancellation':noise_diagram(p,1,'headphones')
    elif kind=='polarization':polar_diagram(p,2,'screen')
    else:induction_diagram(p,1,'toothbrush')
    p.rr((28,1040,692,1210),INK,r=26)
    p.text((360,1098),topic['object'],35,PAPER,'mm')
    p.text((360,1161),'每天拆懂一个生活原理',25,'#B5CDC3','mm')
    return p.im
