"""从实际编码成片抽帧，核对声音与字幕；不以代码预览冒充最终画面。"""
from pathlib import Path
import json,subprocess,hashlib,math,re,unicodedata,sys
from PIL import Image

def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def norm(s):return ''.join(c for c in unicodedata.normalize('NFKC',s)if not unicodedata.category(c).startswith(('P','Z'))and not c.isspace())
def execute(args):return subprocess.run(args,check=True,capture_output=True,text=True).stdout

def extract(root):
    video=root/'video.mp4';cover=root/'cover.jpg'
    topic=json.loads((root/'render-script.json').read_text());script=json.loads((root/'script.json').read_text());times=json.loads((root/'timeline.json').read_text())
    if not 6<=len(times)<=8 or len(times)!=len(topic['scenes']):raise RuntimeError('QUALITY_TIMELINE_INVALID')
    if norm(''.join(s['narration']for s in script['scenes']))!=norm(''.join(c['text']for s in topic['scenes']for c in s['subtitleCues'])):raise RuntimeError('QUALITY_CAPTIONS_MISMATCH')
    probe=json.loads(execute(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(video)]));duration=float(probe['format']['duration'])
    if not math.isfinite(duration)or not 25<=duration<=75:raise RuntimeError('QUALITY_DURATION_INVALID')
    if not any(s['codec_type']=='audio'for s in probe['streams']):raise RuntimeError('QUALITY_AUDIO_MISSING')
    cursor=0
    for s,t in zip(topic['scenes'],times):
        if s['key']!=t['key']or abs(t['startSec']-cursor)>.05:raise RuntimeError('QUALITY_SCENE_ORDER_INVALID')
        if not all(math.isfinite(t[k])for k in ['startSec','durationSec','speechSec'])or t['durationSec']<t['speechSec']or t['speechSec']<=0:raise RuntimeError('QUALITY_SPEECH_OVERFLOW')
        if any(not 0<=c['startSec']<c['endSec']<=t['speechSec']+.05 for c in s['subtitleCues']):raise RuntimeError('QUALITY_CAPTION_TIMING_INVALID')
        cursor+=t['durationSec']
    if abs(cursor-duration)>.5:raise RuntimeError('QUALITY_DURATION_MISMATCH')
    # 全片解码并检查峰值；视觉模型不接收音频，不让它假报听审。
    loud=subprocess.run(['ffmpeg','-hide_banner','-threads','2','-filter_threads','1','-i',str(video),'-af','volumedetect','-f','null','-'],check=True,capture_output=True,text=True).stderr
    match=re.search(r'max_volume: ([\-\d.]+) dB',loud)
    if not match or not -50<float(match[1])<0:raise RuntimeError('QUALITY_VOLUME_INVALID')
    peak=float(match[1]);sheet=Image.new('RGB',(1440,1920),'#F4EFE5')
    def shot(t,dest,width):
        if not 0<=t<duration:raise RuntimeError('QUALITY_SHOT_OUT_OF_RANGE')
        execute(['ffmpeg','-v','error','-ss',str(t),'-threads','2','-i',str(video),'-frames:v','1','-vf',f'scale={width}:-2','-threads','2','-q:v','2','-y',str(dest)])
    # 首3秒单独取两帧，再按镜头取样，避免只审中段而漏掉开头。
    ticks=[.6,min(2.2,duration-.1)]+[t['startSec']+t['durationSec']*.62 for t in times]
    for i,tick in enumerate(ticks):
        dest=root/f'quality-shot-{i}.jpg';shot(tick,dest,360)
        sheet.paste(Image.open(dest).resize((360,640)),((i%4)*360,(i//4)*640))
    sheet.save(root/'quality-sheet.jpg',quality=94)
    for stage,name in [('explain','quality-explain.jpg'),('compare','quality-compare.jpg')]:
        i=next(i for i,s in enumerate(topic['scenes'])if s['stage']==stage);t=times[i];shot(t['startSec']+t['durationSec']*.6,root/name,720)
    images=['quality-sheet.jpg','quality-explain.jpg','quality-compare.jpg','cover.jpg']
    manifest={'videoSha256':sha(video),'coverSha256':sha(cover),'durationSec':duration,'maxVolumeDb':peak,'images':{n:sha(root/n)for n in images},'fullDecode':True,'captionSourceMatches':True,'audioFitsScenes':True}
    (root/'final-frames.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'framesReady':True,'durationSec':duration,'maxVolumeDb':peak,'images':len(images)}))

if __name__=='__main__':extract(Path(sys.argv[1]).resolve())
