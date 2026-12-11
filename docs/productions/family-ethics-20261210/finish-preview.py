"""仅打包明确缺三段的制作预览；不将其写成整集通过。"""
import hashlib,json,re,subprocess
from pathlib import Path
root=Path(__file__).resolve().parent
out=root/'out';work=out/'preview';work.mkdir(parents=True,exist_ok=True)
source=out/'E01-preview-base.mp4';destination=out/'E01-preview-63s.mp4'
expected_duration=json.loads((root/'selected-preview-manifest.json').read_text())['targetDurationSeconds']
def run(args):
 return subprocess.run(args,check=True,capture_output=True,text=True,timeout=600)
measurement=run(['ffmpeg','-hide_banner','-nostdin','-threads','1','-i',str(source),'-vn','-af','loudnorm=I=-18:LRA=9:TP=-2:print_format=json','-f','null','-'])
blocks=re.findall(r'\{\s*"input_i"[\s\S]*?\}',measurement.stderr)
if not blocks:raise RuntimeError('没有实际音轨测量')
stats=json.loads(blocks[-1]);(work/'audio-measurement.json').write_text(json.dumps(stats,indent=2))
if not all(re.fullmatch(r'-?\d+(?:\.\d+)?',stats[k]) for k in ['input_i','input_tp','input_lra','input_thresh','target_offset']):raise RuntimeError('声音测量无效')
af='loudnorm=I=-18:LRA=9:TP=-2:measured_I={input_i}:measured_TP={input_tp}:measured_LRA={input_lra}:measured_thresh={input_thresh}:offset={target_offset}:linear=true:print_format=json'.format(**stats)
encoded=run(['ffmpeg','-hide_banner','-nostdin','-y','-threads','1','-i',str(source),'-map','0:v:0','-map','0:a:0','-vf','ass='+str(work/'E01.ass'),'-af',af,'-c:v','libx264','-threads','1','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-ar','48000','-movflags','+faststart','-t',str(expected_duration),str(destination)])
(work/'encode.log').write_text(encoded.stderr)
font='/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'
(work/'cover-title.txt').write_text('妈的饭\n也会凉')
(work/'cover-caption.txt').write_text('她不是不饿，是一直没轮到她')
(work/'cover-preview.txt').write_text('制作预览 · 缺3段')
vf=f'drawbox=x=0:y=85:w=iw:h=250:color=black@0.45:t=fill,drawtext=fontfile={font}:textfile={work}/cover-title.txt:fontsize=58:fontcolor=white:borderw=3:bordercolor=black:x=48:y=102:line_spacing=12,drawtext=fontfile={font}:textfile={work}/cover-caption.txt:fontsize=25:fontcolor=white:borderw=1:bordercolor=black:x=48:y=280,drawtext=fontfile={font}:textfile={work}/cover-preview.txt:fontsize=26:fontcolor=yellow:borderw=2:bordercolor=black:x=48:y=1160'
cover=out/'E01-preview-cover.jpg'
run(['ffmpeg','-v','error','-nostdin','-y','-threads','1','-ss','0.3','-i',str(destination),'-frames:v','1','-vf',vf,'-q:v','2',str(cover)])
probe=json.loads(run(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(destination)]).stdout)
result={'scope':'preview','fullEpisode':False,'missingCards':['C05','C07','C10'],'file':str(destination),'sha256':hashlib.sha256(destination.read_bytes()).hexdigest(),'cover':str(cover),'coverSha256':hashlib.sha256(cover.read_bytes()).hexdigest(),'duration':float(probe['format']['duration']),'humanListeningReview':False,'independentPreviewReview':'pending','sourceOriginalAudioPreserved':True}
(root/'generation-receipts/preview-render-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps(result,ensure_ascii=False))
