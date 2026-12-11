"""分隔换热、地板储热与磁化回线；无量纲原理模型。"""
import math
from convection import INK,TEAL,CORAL,BLUE,MUTED,GOLD,PAPER,mix
import optics_thermostat as layout
MODES={'heatRecovery':['hr-room','hr-guess','hr-wall','hr-compare','hr-limit','hr-recap'],'floorStorage':['floor-room','floor-guess','floor-store','floor-cool','floor-limit','floor-recap'],'magneticHysteresis':['mag-pan','mag-guess','mag-domains','mag-loop','mag-limit','mag-recap']}
def recovery_state(e=.65):
 return dict(outdoor=0,indoor=20,fresh=20*e,exhaust=20*(1-e))
def floor_state(t,tau=5):
 v=math.exp(-max(t,0)/tau)
 return dict(temperature=20+15*v,stored=v,released=1-v,heat_flow=v/tau,heater=0)
def magnetic_state(phase,lag=.55):
 return dict(H=math.cos(phase),M=math.cos(phase-lag))
def loop_area(lag=.55):
 return math.pi*math.sin(lag)
def flow(p,y,t,warm=False,left=False):
 for i in range(8):
  u=(i/8+t*.13)%1;u=1-u if left else u;x=94+532*u
  c=mix(BLUE,CORAL,u if warm else 1-u)
  p.arrow((x+10 if left else x-10,y),(x-10 if left else x+10,y),c,4)
def exchanger(p,t):
 p.rr((74,501,646,791),'#E4E5DB',r=15,outline=INK,width=4)
 p.rr((83,512,637,625),'#EFDBC9',r=4);p.rr((83,650,637,780),'#CBDFDD',r=4)
 p.rr((83,629,637,645),'#8B9893',r=0)
 flow(p,563,t);flow(p,716,t,False,True)
 for x in [210,360,510]:p.arrow((x,598),(x,680),GOLD,5)
 p.text((360,459),'暖排风向右排出室外',29,CORAL,'mm');p.text((360,831),'冷新风向左进入室内',29,BLUE,'mm')
 p.text((360,906),'灰壁隔开气流，黄箭头表示热流',26,INK,'mm')
def heat(p,t,mode):
 if mode=='hr-room' and t>=1.6:
  exchanger(p,t)
  q=min(1,(t-1.6)/3)
  p.rr((83,629,83+554*q,645),GOLD,r=0)
  p.text((360,984),'剖开换热芯：两股气流分开，热穿过壁',25,TEAL,'mm')
  return
 if mode in ('hr-room','hr-guess'):
  p.rr((401,447,647,904),'#DEE5DB',r=10,outline=INK,width=5)
  p.line([(414,719),(629,719)],INK,5);p.rr((463,746,607,811),CORAL,r=8)
  p.text((522,863),'暖房间',27,INK,'mm');p.text((155,471),'冷室外',30,BLUE,'mm')
  p.rr((236,546,433,716),'#BBCAC1',r=16,outline=INK,width=4)
  flow(p,578,t,True,True);flow(p,677,t,True)
  p.text((336,630),'换热芯',27,INK,'mm')
  p.text((360,978),'两路空气经过同一个换热芯',28,TEAL,'mm')
  if mode=='hr-guess':p.text((360,399),'空气不混合，热能过去吗？',30,INK,'mm')
  return
 if mode=='hr-compare':
  for y,e,label in [(513,0,'无热回收'),(747,.65,'有热回收')]:
   p.text((82,y-70),label,30)
   p.rr((84,y,635,y+53),'#D5E2DF',r=5)
   for i in range(16):p.rr((85+i*34,y+2,118+i*34,y+51),mix(BLUE,CORAL,e*i/15),r=0)
   for i in range(6):
    x=100+510*((t*.12+i/6)%1);p.arrow((x-8,y+27),(x+8,y+27),INK,3)
   p.text((90,y+83),'同样冷新风 →',24,BLUE);p.text((447,y+83),'较暖' if e else '仍冷',27,CORAL if e else BLUE)
  p.text((360,973),'相同进风和室温，比较出风温差',25,TEAL,'mm');return
 exchanger(p,t)
 p.text((360,984),'回收部分热量；风机仍需用电' if mode=='hr-limit' else '送走空气，留回部分热量' if mode=='hr-recap' else '冬季：热由暖排风传向冷新风',27,TEAL,'mm')
 if mode=='hr-limit':p.text((360,1025),'仅画显热交换，非所有新风机结构',22,MUTED,'mm')
def slab(p,t,store=False):
 v=min(1,t/5) if store else floor_state(t)['stored']
 p.rr((84,620,636,845),mix('#D5D5C9',CORAL,v*.6),r=5,outline=INK,width=4)
 p.line([(85,620),(635,620)],INK,8)
 for x in [155,285,415,545]:
  p.ellipse((x-24,753,x+24,794),CORAL if store else MUTED,outline=INK,width=3)
  if store:p.arrow((x,745),(x,677),GOLD,4)
  p.arrow((x,601),(x,506-15*math.sin(t+x)),CORAL,3+round(v*3))
 p.text((360,889),'地板蓄热层截面',29,INK,'mm')
 p.text((360,455),'加热中：内能增加' if store else '热源已停，地板仍比室内暖',28,CORAL,'mm')
 p.text((360,938),'储存的内能',25,INK,'mm')
 p.rr((161,971,559,1000),'#D1DAD1',r=4);p.rr((162,972,163+394*max(.01,v),999),CORAL,r=3)
def floor(p,t,mode):
 if mode=='floor-store':slab(p,t,True);return
 if mode in ('floor-cool','floor-limit'):
  p.text((360,414),'同一地板：停热后的变化',30,INK,'mm')
  for i,(cx,q) in enumerate([(191,0),(530,t+2)]):
   s=floor_state(q,8 if mode=='floor-limit' else 5)
   p.rr((cx-123,580,cx+123,723),mix('#DBDDD1',CORAL,s['stored']*.65),r=5,outline=INK,width=3)
   p.text((cx,488),'刚停热' if i==0 else '过一段时间',26,INK,'mm');p.text((cx,776),'热源：停',25,MUTED,'mm')
   p.rr((cx-108,839,cx+108,864),'#D1DAD1',r=3);p.rr((cx-108,839,cx-107+215*s['stored'],864),CORAL,r=3)
   for j in range(3):p.arrow((cx-65+j*65,563),(cx-65+j*65,519-10*math.sin(t)),CORAL,3)
  p.text((360,932),'内能减少，温度逐渐下降',28,TEAL,'mm')
  p.text((360,1000),'厚度、材料与散热条件决定快慢' if mode=='floor-limit' else '固定室温的简化趋势，时间非实测',25,MUTED,'mm');return
 if mode in ('floor-room','floor-guess'):
  p.line([(103,461),(103,858),(618,858),(618,461)],INK,5);p.rr((108,861,613,932),mix('#D8D6C9',CORAL,.55),r=2)
  p.rr((365,661,552,723),'#A4BEB1',r=12);p.line([(385,720),(385,819)],INK,8);p.line([(529,720),(529,819)],INK,8)
  p.rr((148,547,273,630),'#E2E6D9',r=9,outline=INK,width=3);p.text((211,588),'已停热',23,MUTED,'mm')
  for x in [192,311,430,549]:p.arrow((x,850),(x,785-15*math.sin(t)),CORAL,4)
  p.text((360,999),'热源停了，脚下还在放热',29,TEAL,'mm')
  if mode=='floor-guess':p.text((360,401),'热量暂存在什么地方？',30,INK,'mm')
  return
 slab(p,t)
def loop_panel(p,t):
 cx,cy,rx,ry=361,671,232,179
 p.arrow((85,cy),(648,cy),INK,3);p.arrow((cx,914),(cx,433),INK,3)
 pts=[]
 for i in range(181):
  s=magnetic_state(math.tau*i/180);pts.append((cx+rx*s['H'],cy-ry*s['M']))
 p.d.polygon([tuple(round(v*p.s) for v in point) for point in pts],fill='#E9D5AD')
 p.line(pts,TEAL,5);s=magnetic_state(t*.9);x,y=cx+rx*s['H'],cy-ry*s['M'];p.ellipse((x-10,y-10,x+10,y+10),CORAL)
 for q in [1,3,4.3,5.7]:
  a=magnetic_state(q);b=magnetic_state(q+.14);p.arrow((cx+rx*a['H'],cy-ry*a['M']),(cx+rx*b['H'],cy-ry*b['M']),TEAL,3)
 p.text((559,cy+39),'外磁场 H',23,INK,'mm');p.text((408,452),'磁化 M',25,INK,'mm')
 p.text((360,963),'回线面积对应每周期损耗',27,TEAL,'mm');p.text((360,1017),'无量纲简化回线，形状非实测',23,MUTED,'mm')
def magnet(p,t,mode):
 if mode=='mag-loop':loop_panel(p,t);return
 if mode=='mag-guess':
  p.text((360,416),'相同的外场，磁化会相同吗？',29,INK,'mm')
  for cx,label,sign in [(190,'刚从较强场减小',-1),(529,'刚从反向场增大',1)]:
   p.text((cx,490),label,25,INK,'mm')
   p.rr((cx-125,563,cx+125,804),'#D8DDD1',r=10,outline=INK,width=3)
   p.arrow((cx-70,536),(cx+70,536),BLUE,5)
   p.text((cx,678),'？',65,TEAL,'mm')
   p.text((cx,852),'此刻外场 H 相同',23,BLUE,'mm')
   p.arrow((cx-55,922),(cx+55,922),GOLD,3)
   x=cx+sign*42*math.sin(t*.6);p.ellipse((x-7,915,x+7,929),CORAL)
  p.text((360,1008),'先比较经历，下一镜揭开磁化状态',25,TEAL,'mm');return
 if mode=='mag-domains':
  p.text((360,416),'沿外场方向，净磁化不同',30,INK,'mm')
  for cx,count,label in [(190,8,'从较强场减小'),(529,4,'从反向场增大')]:
   p.text((cx,490),label,27,INK,'mm')
   p.rr((cx-125,563,cx+125,804),'#D8DDD1',r=10,outline=INK,width=3)
   p.arrow((cx-70,536),(cx+70,536),BLUE,5)
   for i in range(9):
    x=cx-76+(i%3)*76;y=613+(i//3)*67;sign=1 if i<count else -1
    p.arrow((x-22*sign,y),(x+22*sign,y),CORAL,4)
   net=(2*count-9)/9
   p.text((cx,852),'净磁化 M',24,TEAL,'mm')
   p.arrow((cx-90*net,898),(cx+90*net,898),TEAL,5)
   x=cx-90*net+180*net*((t*.3)%1);p.ellipse((x-4,894,x+4,902),GOLD)
  p.text((360,962),'磁畴同向、反向占比 → 沿 H 的净值',25,CORAL,'mm')
  p.text((360,1012),'离散示意，非真实磁畴数量或形状',23,MUTED,'mm');return
 p.rr((106,747,614,879),INK,r=20);p.rr((156,523,564,743),'#B8C9BE',r=25,outline=INK,width=5)
 p.line([(156,561),(88,561)],INK,9);p.line([(564,561),(631,561)],INK,9)
 for i in range(9):
  x=200+(i%3)*154;y=590+(i//3)*52;a=1 if i < round(4.5*(1+magnetic_state(t)['M'])) else -1;p.arrow((x-20*a,y),(x+20*a,y),CORAL,3)
 for x in [218,360,502]:
  if math.cos(t)>=0:p.arrow((x-45,934),(x+45,934),BLUE,5)
  else:p.arrow((x+45,934),(x-45,934),BLUE,5)
 p.text((360,451),'铁磁锅底里的磁化也在往返',29,INK,'mm')
 p.text((360,985),'实际还存在涡流热，两者须区分' if mode=='mag-limit' else '变化磁场 → 反复磁化 → 耗散成热',26,TEAL,'mm')
 if mode=='mag-recap':
  p.rr((160,926,160+390*min(.99,t/7),945),GOLD,r=3)
  p.text((360,1031),'不代表磁滞占主导；比例随条件变化',22,MUTED,'mm')
DRAW={'heatRecovery':heat,'floorStorage':floor,'magneticHysteresis':magnet}
def render_frame(topic,scene,local,duration,episode,scale=1):
 return layout.render_frame(topic,scene,local,duration,episode,scale,draw=DRAW,modes=MODES)
def cover(topic,episode,scale=1):
 return layout.cover(topic,episode,scale,draw=DRAW,modes=MODES,split_at_comma=True)
