"""电磁炉涡流、蒸发表面能量选择和门力臂；定性机制，非实验测量。"""
import math
from convection import Painter, PAPER, INK, TEAL, CORAL, BLUE, MUTED, GOLD, ease, mix
import optics_thermostat as layout

MODES={
 'inductionCooktop':['cooktop','cooktop-guess','cooktop-field','pan-eddy','cooktop-compare','cooktop-limits','cooktop-recap'],
 'evaporation':['water-surface','evap-guess','surface-escape','evap-energy','evap-heat','evap-limits','evap-recap'],
 'leverArm':['door','door-guess','door-arm','door-force','door-angle','door-limits','door-recap']}
MOVING_MODES={'cooktop','cooktop-field','pan-eddy','cooktop-compare','cooktop-recap','water-surface','surface-escape','evap-energy','evap-heat','evap-recap','door','door-force','door-angle','door-recap'}

def induction_state(t,alternating=True):
    # 无量纲低速展示：B=sin(wt)，感应电动势正比于-dB/dt，焦耳热正比电流平方。
    phase=math.pi*t
    b=math.sin(phase)if alternating else 1
    emf=-math.cos(phase)if alternating else 0
    return {'field':b,'emf':emf,'power':emf*emf}

def loop(p,cx,cy,rx,ry,t,current=1,color=CORAL):
    pts=[(cx+rx*math.cos(i*math.tau/80),cy+ry*math.sin(i*math.tau/80))for i in range(81)]
    p.line(pts,color,4)
    # 箭头只沿锅底内闭环，不跨玻璃；磁场箭头与电流明确分色。
    sign=1 if current>=0 else -1
    for phase in [t*sign*2,t*sign*2+math.pi]:
        a=(cx+rx*math.cos(phase),cy+ry*math.sin(phase))
        b=(cx+rx*math.cos(phase+.16*sign),cy+ry*math.sin(phase+.16*sign))
        if abs(current)>.04:p.arrow(a,b,color,5)

def cooktop(p,t,small=False):
    s=induction_state(t)
    p.rr((117,498,603,672),'#D4DFD7',r=28,outline=TEAL,width=5)
    p.rr((130,510,590,648),PAPER,r=16)
    p.line([(111,526),(65,526)],INK,12);p.line([(609,526),(655,526)],INK,12)
    p.rr((135,651,585,675),mix('#99B2AA',CORAL,.25+.4*ease(t/3)),r=4)
    p.text((360,559),'适配锅具截面',29,None,'mm')
    p.rr((74,728,646,754),'#A6CBD0',r=4,outline=BLUE,width=2)
    p.text((360,787),'玻璃面板',26,BLUE,'mm')
    for x in range(175,551,42):p.ellipse((x-27,849,x+27,877),None,outline=TEAL,width=4)
    loop(p,360,863,190,13,t,s['field'],TEAL)
    p.text((360,919),'下方线圈：交变电流',27,TEAL,'mm')
    for x in [205,360,515]:
        a,b=((x,843),(x,630))if s['field']>=0 else((x,630),(x,843))
        p.arrow(a,b,BLUE,3+round(abs(s['field'])*3))
    p.text((360,1003),'蓝：变化磁场；能量隔着玻璃传递',25,None,'mm')

def induction_diagram(p,t,mode):
    if mode in ['cooktop','cooktop-recap']:
        # 外观镜先给出具体炉具与锅；回顾镜再明确锅→食物的传热方向。
        p.text((360,383),'无火焰：热首先在锅底产生',28,None,'mm')
        p.rr((101,713,619,939),INK,r=28)
        p.ellipse((150,739,570,889),None,outline=BLUE,width=4)
        p.rr((163,531,557,808),'#B8CAC0',r=33,outline=TEAL,width=4)
        p.rr((176,542,544,786),'#BFD9D2',r=24)
        p.rr((178,757,542,788),mix('#B4ADA1',CORAL,ease(t/3)),r=0)
        p.line([(167,564),(95,564)],INK,12);p.line([(553,564),(625,564)],INK,12)
        p.ellipse((174,512,546,578),'#91BEC1',outline=TEAL,width=4)
        for i,x in enumerate([260,360,460]):
            p.ellipse((x-20,609,x+20,647),GOLD)
            if mode=='cooktop-recap':p.arrow((x,739),(x,674-12*math.sin(t+i)),CORAL,5)
        p.ellipse((546,867,568,889),CORAL)
        p.text((360,984),'锅底发热 → 食物升温'if mode=='cooktop-recap'else'上面是锅，下面是电磁炉',28,None,'mm')
        return
    if mode=='cooktop-guess':
        p.text((360,383),'分开看：能量怎样到锅底？',29,None,'mm')
        p.rr((161,454,559,592),'#C9D9CD',r=27,outline=TEAL,width=4)
        p.text((360,520),'适配金属锅底',29,None,'mm')
        p.rr((106,694,614,719),'#A6CBD0',r=4)
        p.text((360,755),'玻璃面板',26,BLUE,'mm')
        for x in range(199,540,43):p.ellipse((x-28,854,x+28,885),None,outline=TEAL,width=4)
        p.text((360,948),'下方线圈',28,TEAL,'mm')
        p.text((360,633),'？',45,CORAL,'mm')
        p.text((360,1010),'先找传递能量的环节',26,None,'mm');return
    if mode=='pan-eddy':
        s=induction_state(t)
        p.text((360,382),'放大锅底俯视：电流绕圈',29,None,'mm')
        p.ellipse((113,457,607,918),'#C5D4C8',outline=TEAL,width=5)
        for cx,cy in [(255,607),(463,607),(255,792),(463,792)]:
            loop(p,cx,cy,75,61,t,s['emf'])
        p.text((360,968),'橙色箭头：金属锅底内的闭合涡流',26,CORAL,'mm')
        p.text((360,1020),'电阻消耗电能 → 锅底发热',27,None,'mm');return
    if mode=='cooktop-compare':
        p.text((360,381),'理想比较：磁场变化才有感应',28,None,'mm')
        for cx,ac,label in [(190,True,'持续变化'),(530,False,'稳定不变')]:
            state=induction_state(t,ac)
            p.ellipse((cx-130,505,cx+130,753),'#C5D4C8',outline=TEAL,width=4)
            loop(p,cx,626,90,61,t,state['emf'],CORAL if ac else MUTED)
            p.text((cx,435),label,29,None,'mm')
            p.text((cx,810),'涡流方向交替'if ac else'稳态无感应涡流',24,None,'mm')
            for x in [cx-42,cx+42]:
                b=state['field'];p.arrow((x,950 if b>=0 else 864),(x,864 if b>=0 else 950),BLUE,4)
        p.text((360,1007),'比较磁场变化，不比较火焰大小',25,None,'mm');return
    cooktop(p,t)
    if mode=='cooktop-guess':
        p.text((360,379),'没有火焰，锅底怎样接到能量？',28,None,'mm')
    elif mode=='cooktop-field':
        p.text((360,379),'磁场变化，锅底同时出现涡流',28,None,'mm')
        # 在放大的金属底层内叠加闭环，让因果联动可直接见到。
        p.rr((136,626,584,675),'#D8A586',r=3)
        for x in [225,360,495]:
            a,b=((x,725),(x,612))if induction_state(t)['field']>=0 else((x,612),(x,725))
            p.arrow(a,b,BLUE,4)
        for cx in [225,360,495]:loop(p,cx,651,49,15,t,induction_state(t)['emf'])
        p.text((360,592),'放大的金属锅底',25,CORAL,'mm')
        p.rr((47,966,673,1040),PAPER,r=6)
        p.text((360,985),'蓝：变化磁场；橙：锅底内感应电流',25,None,'mm')
        p.text((360,1024),'电子不穿玻璃，感应电流留在锅底',23,MUTED,'mm')
    elif mode=='cooktop-limits':
        p.rr((43,934,677,1040),PAPER,r=8)
        p.text((360,954),'锅会把热传回炉面：停机也可能烫',26,CORAL,'mm')
        p.text((360,1008),'须适配锅具；铁磁材料还有磁滞热',25,None,'mm')
    else:p.text((360,379),'线圈 → 变化磁场 → 锅底发热',28,None,'mm')

PARTICLES=[{'id':i,'energy':e,'surface':i>=6}for i,e in enumerate([1,2,2,3,4,5,8,9])]
def evaporation_state(t):
    # 有限粒子选择示意：跟踪同一组粒子，只有表面有足够能量的两例被选中逸出。
    escaped=[dict(p)for p in PARTICLES if p['surface']and t>=(1 if p['id']==7 else 2)]
    ids={p['id']for p in escaped};liquid=[dict(p)for p in PARTICLES if p['id']not in ids]
    return {'liquid':liquid,'escaped':escaped,'mean_energy':sum(p['energy']for p in liquid)/len(liquid)}

def water(p,t,escape=True,heat=False):
    p.line([(112,531),(112,889),(608,889),(608,531)],INK,7)
    p.rr((119,612,601,880),'#C1DEDA',r=0)
    p.line([(120+i,612+3*math.sin(i/44+t))for i in range(480)],BLUE,4)
    state=evaporation_state(t)if escape else evaporation_state(0)
    for particle in state['liquid']+state['escaped']:
        i=particle['id'];surf=particle['surface'];col=CORAL if surf else TEAL
        x=195+(i%3)*160+7*math.sin(t*(.8+particle['energy']*.2)+i)
        y=623 if surf else 714+(i//3)*107
        if particle in state['escaped']:
            start=1 if i==7 else 2;progress=ease((t-start)/1.6)
            y=623-progress*193;x+=progress*(30 if i==7 else-30)
        else:y+=6*math.cos(t*(.8+particle['energy']*.2)+i)
        p.ellipse((x-12,y-12,x+12,y+12),col)
        if surf:p.line([(x-3,y+23),(x+2,y+11)],CORAL,3)
    if escape:
        p.arrow((244,578),(244,450),CORAL,5);p.arrow((491,578),(491,450),CORAL,5)
        p.text((360,393),'表面部分高能分子能够逸出',28,None,'mm')
    else:p.text((360,393),'水没烧开，水面也在蒸发',29,None,'mm')
    p.text((360,939),'分子速度有快有慢；逸出需要能量',26,None,'mm')
    if heat:
        p.arrow((40,762),(103,762),GOLD,7);p.arrow((679,762),(616,762),GOLD,7)
        p.text((360,1002),'周围环境也可向水补充热量',27,None,'mm')
    else:p.text((360,1002),'粒子与速度为定性简图，无沸腾气泡',24,MUTED,'mm')

def evaporation_diagram(p,t,mode):
    if mode=='evap-energy':
        p.text((360,383),'同一组粒子：比较逸出前后',29,None,'mm')
        states=[evaporation_state(0),evaporation_state(t)]
        for cx,s,label in zip([190,530],states,['逸出前','逸出后']):
            p.rr((cx-125,479,cx+125,729),'#C1DEDA',r=10,outline=TEAL,width=3)
            for j,particle in enumerate(s['liquid']):
                x=cx-76+(j%3)*76;y=535+(j//3)*70
                p.ellipse((x-11,y-11,x+11,y+11),CORAL if particle['surface']else TEAL)
            p.text((cx,431),label,29,None,'mm')
            p.rr((cx-100,839,cx-100+200*s['mean_energy']/4.25,867),CORAL,r=6)
            p.text((cx,783),'剩余平均运动能量',22,None,'mm')
        p.text((360,938),'较高能量分子离开 → 剩余平均值下降',25,None,'mm')
        p.text((360,1005),'只示意筛选趋势；未按真实分子比例',24,MUTED,'mm');return
    if mode=='evap-limits':
        p.text((360,383),'封闭时：离开，也会返回',29,None,'mm')
        p.rr((130,493,590,895),'#DFE7D9',r=10,outline=INK,width=4)
        p.rr((137,741,583,888),'#C1DEDA',r=0)
        p.line([(120,485),(600,485)],INK,9)
        p.arrow((265,733),(265,567),CORAL,6);p.arrow((457,567),(457,733),BLUE,6)
        p.text((265,794),'蒸发',27,CORAL,'mm');p.text((457,794),'凝结',27,BLUE,'mm')
        p.text((360,945),'达到平衡时，离开与返回速率相等',25,None,'mm')
        p.text((360,1005),'降温还受补热、湿度与通风影响',25,MUTED,'mm');return
    if mode=='water-surface':
        p.text((360,393),'桌上的水：表面也有分子逸出',28,None,'mm')
        p.line([(191,492),(214,925),(506,925),(529,492)],INK,7)
        p.rr((222,666,498,917),'#C1DEDA',r=0)
        for i in range(12):
            x=248+(i%4)*69+3*math.sin(t+i);y=713+(i//4)*69
            p.ellipse((x-7,y-7,x+7,y+7),TEAL)
        p.arrow((310,650),(310,518),CORAL,5)
        p.text((360,1004),'接下来放大水面；无体内沸腾气泡',25,MUTED,'mm');return
    water(p,t,mode!='evap-guess',mode in ['evap-heat','evap-recap'])
    if mode=='evap-guess':p.text((360,470),'没起泡，就没有分子离开吗？',28,CORAL,'mm')


def torque(radius,force,angle):return radius*force*math.sin(math.radians(angle))
def force_for_torque(target,radius):
    if radius<=0:raise ValueError('力臂须大于零')
    return target/radius

def door_panel(p,ox,oy,length,angle,point=1,force=1,caption='',direction=None):
    # 顶视图：门在xy平面内旋转。力作用线在受力点，垂足由向量投影计算。
    u=(math.cos(angle),math.sin(angle));v=(u[1],-u[0])
    end=(ox+length*u[0],oy+length*u[1]);p.line([(ox,oy),end],TEAL,22)
    p.line([(ox-22,oy-34),(ox-22,oy+34)],INK,9)
    p.ellipse((ox-12,oy-12,ox+12,oy+12),GOLD,outline=INK,width=3)
    hx,hy=ox+length*.93*u[0],oy+length*.93*u[1]
    p.ellipse((hx-6,hy-6,hx+6,hy+6),PAPER,outline=INK,width=2)
    at=(ox+length*point*u[0],oy+length*point*u[1])
    vec=v if direction is None else direction
    endpoint=(at[0]+vec[0]*73*force,at[1]+vec[1]*73*force)
    p.arrow(at,endpoint,CORAL,6)
    # 受力线向两侧延伸，足点是轴在该直线上的正交投影。
    projection=(ox-at[0])*vec[0]+(oy-at[1])*vec[1]
    foot=(at[0]+projection*vec[0],at[1]+projection*vec[1])
    p.line([(at[0]-vec[0]*85,at[1]-vec[1]*85),(at[0]+vec[0]*155,at[1]+vec[1]*155)],'#BDADA0',2)
    p.line([(ox,oy),foot],GOLD,5)
    p.ellipse((at[0]-7,at[1]-7,at[0]+7,at[1]+7),CORAL)
    if caption:p.text((360,oy+103),caption,27,None,'mm')
    return {'axis':(ox,oy),'point':at,'foot':foot,'force':vec}

def lever_diagram(p,t,mode):
    q=ease(t/3)
    if mode in ['door-guess','door-force','door-limits']:
        p.text((360,379),'同样的力，哪边更容易转？'if mode=='door-guess'else'同一扇门，比较相同转动效果',28,None,'mm')
        for y,point,force,label in [(600,.35,.81/.35,'靠近门轴：所需力大'),(870,.9,.9,'靠近把手：所需力小')]:
            # 等力矩：point×force固定；两门在同一时间具有相同角位移。
            if mode=='door-guess':force=1;label='近轴施力'if point<.5 else'远轴施力'
            angle=-.18*q if mode=='door-force'else 0
            door_panel(p,115,y,480,angle,point,force,label)
        p.text((360,999),'同门、同力、垂直用力；先预测转动效果'if mode=='door-guess'else'同门、同效果、垂直用力；箭头长表示力',24,MUTED,'mm');return
    if mode=='door-angle':
        p.text((360,382),'同一位置，改变施力方向',29,None,'mm')
        door_panel(p,125,535,460,0,.88,1,'垂直门板：力臂长',direction=(0,-1))
        door_panel(p,125,825,460,0,.88,1,'沿着门板：力臂为零',direction=(-1,0))
        # 独立旋转指示器，让方向改变与转动效果可直接比较。
        a=-.2*q;p.line([(126,535),(126+98*math.cos(a),535+98*math.sin(a))],BLUE,4)
        p.text((360,1011),'金色线段：门轴到力作用线的垂距',24,MUTED,'mm');return
    angle=-.35*q if mode in ['door','door-recap']else-.2
    p.text((360,380),'俯视：门绕固定门轴转动',29,None,'mm')
    state=door_panel(p,121,756,476,angle,.91,1.7)
    p.text((118,817),'门轴',27,None,'mm')
    p.text((518,832),'把手附近施力',25,CORAL,'mm')
    # 垂直施力时足点即受力点，展示直角标记而非把任意杆长当力臂。
    x,y=state['foot'];u=(math.cos(angle),math.sin(angle));v=state['force']
    p.line([(x-20*u[0],y-20*u[1]),(x-20*u[0]+20*v[0],y-20*u[1]+20*v[1]),(x+20*v[0],y+20*v[1])],GOLD,3)
    p.text((360,913),'金色：门轴到力作用线的垂直距离',25,None,'mm')
    p.text((360,985),'力矩 = 力 × 垂直力臂',29,TEAL,'mm')

DRAW={'inductionCooktop':induction_diagram,'evaporation':evaporation_diagram,'leverArm':lever_diagram}
def render_frame(topic,scene,local,duration,episode,scale=1):
    return layout.render_frame(topic,scene,local,duration,episode,scale,draw=DRAW,modes=MODES)
def cover(topic,episode,scale=1):
    return layout.cover(topic,episode,scale,draw=DRAW,modes=MODES)
