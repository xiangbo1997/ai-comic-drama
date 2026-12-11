"""冰表面重排、防滑链咬合和夜景多帧；只作定性示意。"""
import math
import random
from functools import lru_cache
from PIL import Image
from convection import INK,TEAL,CORAL,BLUE,MUTED,GOLD,PAPER
import optics_thermostat as layout
MODES={
 'iceSurface':['ice-shoe','ice-guess','ice-molecules','ice-shear','ice-limits','ice-recap'],
 'snowChain':['chain-wheel','chain-guess','chain-contact','chain-compare','chain-limits','chain-recap'],
 'nightStack':['night-phone','night-guess','night-collect','night-align','night-limits','night-recap'],
}
def ice_state(t):
 # 表面示踪点周期移动；内部晶格不随滑块平移，也不画成气体逸出。
 return {'bulk':[(100+c*52,650+r*58)for r in range(4)for c in range(11)],
         'surface':[(90+(c*47+t*29+9*math.sin(c+t))%530,545+r*29+6*math.sin(c*2+t+r))for r in range(2)for c in range(11)]}
def shear_state(t):
 # 鞋底牵引下表层相对深部移动；原位轮廓始终保留供静帧比较。
 q=min(1,max(0,t/1.4));initial=[(-100+c*43,589+r*43)for r in range(2)for c in range(5)]
 return {'amount':q,'shoeShift':28*q,'initial':initial,
         'surface':[(x+(30 if y<610 else 17)*q,y+3*math.sin(i)*q)for i,(x,y)in enumerate(initial)],
         'bulk':[(x,y)for y in [701,748,832]for x in [-100,-50,0,50,100]]}
def chain_state(chained,t):
 area=.22 if chained else 1
 return {'load':1,'area':area,'pressure':1/area,'penetration':20 if chained else 0,
         'resistance':.8 if chained else .16,'driveForce':.65 if chained else .08,'slip':t*(12 if chained else 70)}
def signal_pattern():
 return [(.15 if y<5 else .3)+(.42 if 4<=x<=11 and 4<=y<=12 else 0)+(.12 if x in (7,8)and 7<=y<=11 else 0)for y in range(16)for x in range(16)]
@lru_cache(maxsize=1)
def exposure_frames():
 truth=signal_pattern();rng=random.Random(104)
 return [[v+rng.gauss(0,.17)for v in truth]for _ in range(4)]
def average_exposures(frames):
 if not frames or any(len(f)!=len(frames[0])for f in frames):raise ValueError('帧尺寸不一致')
 return [sum(v)/len(frames)for v in zip(*frames)]
def stack_state(n):
 if n<1:raise ValueError('曝光帧数须为正')
 return {'photons':n*12,'snrGain':math.sqrt(n)}
def shoe(p,x,y):
 p.rr((x-87,y-65,x+20,y+13),CORAL,r=20,outline=INK,width=3)
 p.rr((x-94,y+4,x+113,y+41),INK,r=12)
 for i in range(7):p.line([(x-78+i*28,y+34),(x-68+i*28,y+34)],GOLD,3)
def ice_block(p,t,shoe_top=True):
 p.rr((65,525,655,920),'#C9E1DE',r=18,outline=BLUE,width=3)
 p.rr((67,527,653,598),'#A5D9D4',r=8)
 s=ice_state(t)
 for row in range(4):
  p.line([(100,650+row*58),(620,650+row*58)],'#A1BAB9',2)
 for x,y in s['bulk']:p.ellipse((x-6,y-6,x+6,y+6),BLUE)
 for x,y in s['surface']:p.ellipse((x-6,y-6,x+6,y+6),TEAL)
 if shoe_top:
  x=296+90*math.sin(t*.5);shoe(p,x,480)
  p.arrow((x-80,399),(x+99,399),CORAL,5)
 p.text((360,954),'上：较易重排的表面层；下：冰内晶体',25,INK,'mm')
 p.text((360,1008),'厚度、分子间距与速度均被放大示意',23,MUTED,'mm')
def ice(p,t,mode):
 if mode=='ice-guess':
  p.rr((90,580,630,850),'#C9E1DE',r=16,outline=BLUE,width=3)
  shoe(p,290+60*math.sin(t*.7),535)
  p.text((360,420),'冰内与最外层，会一样吗？',30,INK,'mm')
  p.text((360,708),'？',78,TEAL,'mm');p.text((360,967),'温度仍低于零度，不等于表面毫无变化',25,INK,'mm');return
 if mode=='ice-shear':
  p.text((360,395),'内部作参照，表面层相对重排',28,INK,'mm')
  for cx,surface,label in [(190,False,'内部：规则排列'),(530,True,'表层：剪切重排')]:
   p.rr((cx-135,554,cx+135,865),'#D6E5DF',r=13,outline=BLUE,width=3)
   if not surface:
    for row in range(5):
     y=593+row*53;p.line([(cx-100,y),(cx+100,y)],'#A1BAB9',2)
     for col in range(5):
      x=cx-100+col*50;p.ellipse((x-7,y-7,x+7,y+7),BLUE)
   else:
    state=shear_state(t);q=state['amount']
    p.rr((cx-82,518,cx+82,549),None,r=5,outline=MUTED,width=2)
    shift=state['shoeShift']
    p.rr((cx-65+shift,451,cx+14+shift,523),CORAL,r=15,outline=INK,width=2)
    p.rr((cx-82+shift,519,cx+82+shift,551),INK,r=6)
    p.arrow((cx-82,428),(cx+85,428),CORAL,4)
    for x,y in state['bulk']:
     p.ellipse((cx+x-6,y-6,cx+x+6,y+6),BLUE)
    for (x0,y0),(x,y)in zip(state['initial'],state['surface']):
     p.ellipse((cx+x0-6,y0-6,cx+x0+6,y0+6),None,outline=MUTED,width=2)
     p.arrow((cx+x0,y0),(cx+x,y),CORAL,2)
     p.ellipse((cx+x-6,y-6,cx+x+6,y+6),TEAL)
    p.text((cx,789),'下部蓝点作固定参照',20,BLUE,'mm')
   p.text((cx,912),label,25,INK,'mm')
  p.text((360,975),'空心：表层原位；绿点：相对移动后',24,TEAL,'mm')
  p.text((360,1022),'位移和厚度放大；不是内部融化或普通积水',22,MUTED,'mm');return
 if mode=='ice-limits':
  ice_block(p,t)
  p.text((360,378),'这里只拆表面重排的一部分机制',27,INK,'mm')
  p.arrow((475,426),(526,500),GOLD,5)
  p.text((558,414),'摩擦热',22,CORAL,'mm');return
 ice_block(p,t,mode!='ice-molecules')
 if mode=='ice-molecules':
  p.text((360,405),'表面活动更强，内部保持晶格',29,INK,'mm')
  p.arrow((665,545),(616,555),TEAL,4)
 elif mode=='ice-recap':p.text((360,374),'滑动时，接触层比较容易剪切重排',27,INK,'mm')
 else:p.text((360,374),'冰还没整体融化，鞋底却能滑动',29,INK,'mm')
def wheel(p,cx,cy,r,t,chained):
 p.ellipse((cx-r,cy-r,cx+r,cy+r),INK)
 p.ellipse((cx-r*.66,cy-r*.66,cx+r*.66,cy+r*.66),'#BEC7BA')
 for i in range(6):
  a=i*math.tau/6+t*.7;p.line([(cx,cy),(cx+r*.59*math.cos(a),cy+r*.59*math.sin(a))],MUTED,6)
 p.ellipse((cx-16,cy-16,cx+16,cy+16),TEAL)
 if chained:
  for i in range(14):
   a=i*math.tau/14+t*.7;x=cx+r*math.cos(a);y=cy+r*math.sin(a)
   p.rr((x-13,y-8,x+13,y+8),'#A6A79C',r=5,outline=GOLD,width=3)
def snow_ground(p,x1,x2,y):
 p.rr((x1,y,x2,y+150),'#D5E3DE',r=6,outline=BLUE,width=2)
 for x in range(int(x1)+15,int(x2),29):p.line([(x,y+18),(x+9,y+33)],'#A3BFBD',2)
def contact(p,t,chained=True,cx=360,cy=630,width=520):
 state=chain_state(chained,t)
 x1,x2=cx-width/2,cx+width/2;snow_ground(p,x1,x2,cy+48)
 p.rr((x1+13,cy-65,x2-13,cy+46),INK,r=16)
 if chained:
  for x in [cx-width*.28,cx,cx+width*.28]:
   p.rr((x-27,cy+18,x+27,cy+58+state['penetration']),'#A0A79C',r=9,outline=GOLD,width=4)
  p.text((cx,cy+182),'链节向后挤雪，雪对链节向前推',24,TEAL,'mm')
 else:p.text((cx,cy+182),'缺少链节嵌入的局部结构',23,MUTED,'mm')
 # 相对滑动指示：箭头属于轮胎对雪的趋势，不把摩擦方向画反。
 u=(t*.22)%1;x=x1+30+(width-60)*u
 p.arrow((cx+85,cy-111),(cx-85,cy-111),BLUE,4)
 p.text((cx,cy-149),'胎底相对冰雪向后滑动的趋势',24,BLUE,'mm')
 p.ellipse((x-5,cy-4,x+5,cy+6),PAPER)
def chain(p,t,mode):
 if mode=='chain-contact':
  p.text((360,382),'放大驱动轮底部：链节嵌入冰雪',27,INK,'mm')
  contact(p,t)
  p.arrow((307,754),(403,754),TEAL,6)
  p.text((360,975),'绿箭头：冰雪对驱动轮的向前作用力',24,TEAL,'mm');return
 if mode=='chain-compare':
  p.text((360,385),'固定轮载与冰雪，比较接触形状',27,INK,'mm')
  for cy,chained,label in [(560,False,'无链：底面较平'),(815,True,'有链：突出链节嵌入')]:
   p.text((360,cy-100),label,27,TEAL if chained else MUTED,'mm')
   snow_ground(p,100,620,cy+28);p.rr((116,cy-30,604,cy+27),INK,r=8)
   if chained:
    for x in [195,360,525]:p.rr((x-25,cy+4,x+25,cy+63),GOLD,r=6)
   x=155+(440-(t*(20 if chained else 95))%440);p.ellipse((x-6,cy-16,x+6,cy-4),PAPER)
  p.text((360,1008),'示意形状与阻滑机制，不是刹车距离实测',23,MUTED,'mm');return
 if mode=='chain-guess':
  snow_ground(p,90,630,832);wheel(p,360,646,177,t,True)
  p.text((360,412),'关键在重量，还是接触的形状？',29,INK,'mm')
  p.text((360,997),'把镜头推近接地处，再看链节',26,TEAL,'mm');return
 if mode=='chain-limits':
  snow_ground(p,72,648,816);wheel(p,242,667,143,t,True)
  p.line([(442,552),(581,552),(519,405),(442,552)],CORAL,7);p.text((515,500),'！',51,CORAL,'mm')
  p.text((360,931),'路况、安装方式与限速都要核对',28,INK,'mm')
  p.text((360,1002),'提高抓地 ≠ 任意路况都不打滑',26,CORAL,'mm');return
 snow_ground(p,66,654,834);wheel(p,360,643,182,t,True)
 p.arrow((210,414),(475,414),TEAL,5)
 p.text((360,378),'驱动轮向前，接地链节嵌入冰雪',27,INK,'mm')
 p.text((360,1000),'突出链节改变接触，提供机械咬合' if mode=='chain-recap' else '不是靠给车多加一点重量',26,TEAL,'mm')
@lru_cache(maxsize=64)
def photo_pixels(index,merged=False,shift=0,gain=1):
 values=average_exposures(exposure_frames())if merged else exposure_frames()[index%4]
 im=Image.new('RGB',(16,16));pixels=[]
 for y in range(16):
  for x in range(16):
   xx=x-shift
   v=values[y*16+xx]if 0<=xx<16 else .08
   v=min(1,max(0,v*gain));pixels.append((round(180*v),round(217*v),round(193*v)))
 im.putdata(pixels);return im
def photo(p,x,y,size,index=0,merged=False,shift=0,gain=1):
 im=photo_pixels(index,merged,shift,gain).resize((round(size*p.s),round(size*p.s)),Image.Resampling.NEAREST)
 p.im.paste(im,(round(x*p.s),round(y*p.s)));p.rr((x-2,y-2,x+size+2,y+size+2),None,r=2,outline=TEAL,width=2)
def night(p,t,mode):
 tick=int(t*.8)%4
 if mode=='night-collect':
  p.text((360,396),'同一夜景，连续曝光收集更多光',28,INK,'mm')
  for i in range(4):
   x=65+i*155;photo(p,x,477,125,i)
   p.text((x+62,637),f'第{i+1}帧',24,INK,'mm')
   for j in range(4):
    yy=711+(t*47+j*31+i*13)%122;p.ellipse((x+25+j*21,yy,x+32+j*21,yy+7),GOLD)
  p.rr((79,854,642,900),INK,r=8)
  p.text((360,941),'黄点：采光示意；每帧另有随机起伏',25,INK,'mm')
  p.text((360,1010),'多次曝光增加总采光，不是凭空造光',24,TEAL,'mm');return
 if mode=='night-align':
  p.text((360,391),'对齐相同细节，再合并抑制噪声',28,INK,'mm')
  for i in range(4):
   x=65+i*155;shift=(i-1)*2 if t<1.8 else 0;photo(p,x,468,125,i,shift=shift)
   p.text((x+62,642),f'第{i+1}帧',23,INK,'mm')
   p.text((x+62,685),'偏移'if t<1.8 else'对齐',23,TEAL,'mm')
  for x in [127,282,437,592]:p.arrow((x,712),(360,772),GOLD,3)
  photo(p,262,785,196,merged=True)
  p.text((360,1024),'固定显示增益，重复细节保留、随机起伏减弱',22,TEAL,'mm');return
 if mode=='night-limits':
  p.text((360,398),'相机能对齐，移动主体仍可能变糊',28,INK,'mm')
  for i in range(3):
   x=72+i*211;photo(p,x,484,160,i)
   dx=28*math.sin(t+i);p.ellipse((x+52+dx,540,x+83+dx,576),CORAL)
   p.text((x+80,699),f'第{i+1}次曝光',23,INK,'mm')
  p.arrow((177,788),(543,788),CORAL,5)
  p.text((360,888),'主体位置变了，不能把它们直接叠成一个',25,INK,'mm')
  p.text((360,980),'算法会处理错位；也无法拍出根本没有的光',23,TEAL,'mm');return
 if mode=='night-guess':
  p.text((360,397),'只把一帧调亮，会发生什么？',29,INK,'mm')
  for x,gain,label in [(60,.42,'提亮前'),(402,.6+.4*min(1,t/2),'同一帧提亮')]:
   photo(p,x,510,255,0,gain=gain)
   p.text((x+127,833),label,27,INK,'mm')
  p.text((360,935),'相同噪点也随显示增益一起变显眼',26,INK,'mm')
  p.text((360,1002),'亮度提高，不等于信号更可靠',25,TEAL,'mm');return
 if mode=='night-recap':
  for x,merge,label in [(60,False,'单帧'),(402,True,'四帧对齐合并')]:
   photo(p,x,492,255,tick,merge)
   p.text((x+127,804),label,27,INK,'mm')
  p.text((360,419),'两边显示增益相同：比较噪声与细节',26,INK,'mm')
  x=110+min(1,t/5)*500;p.rr((108,904,x,928),GOLD,r=2)
  p.text((360,979),'采光＋对齐合并＋后续亮度映射',27,TEAL,'mm');return
 p.rr((230,385,490,957),INK,r=30);p.rr((246,425,474,909),'#233E3B',r=11)
 photo(p,260,532,200,tick,merged=t>=1.6)
 p.ellipse((343,921,377,940),PAPER)
 p.text((360,795),'处理中'if t<1.6 else'夜景：合并示意',24,PAPER,'mm')
 p.text((360,1013),'同一个镜头，暗处细节更容易看清',25,TEAL,'mm')
DRAW={'iceSurface':ice,'snowChain':chain,'nightStack':night}
def render_frame(topic,scene,local,duration,episode,scale=1):
 return layout.render_frame(topic,scene,local,duration,episode,scale,draw=DRAW,modes=MODES)
def cover(topic,episode,scale=1):
 return layout.cover(topic,episode,scale,draw=DRAW,modes=MODES,split_at_comma=True)
