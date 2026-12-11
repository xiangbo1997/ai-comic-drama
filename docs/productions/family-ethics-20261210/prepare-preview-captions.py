"""把原台词对齐实际ASR词时间；差异单列待核，绝不把原台词当识别输入。"""
import difflib
import hashlib
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parent
manifest = json.loads((root / "selected-preview-manifest.json").read_text())
out = root / "out/preview"
out.mkdir(parents=True, exist_ok=True)

def chars(text):
    return re.sub(r"[^\w\u4e00-\u9fff]", "", text, flags=re.UNICODE)

def stamp(seconds, ass=False):
    ticks = round(seconds * (100 if ass else 1000))
    scale = 100 if ass else 1000
    s, fraction = divmod(ticks, scale)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02}:{s:02}.{fraction:02}" if ass else f"{h:02}:{m:02}:{s:02},{fraction:03}"

events, evidence = [], []
offset = 0.0
for source in manifest["sources"]:
    code = source["id"]
    text = source.get("captionText") or (root / f"lines/E01-muse/{code}.txt").read_text().strip()
    expected = chars(text)
    asr_path = root / "audio-review" / (Path(source["file"]).stem + ".asr.json")
    asr = json.loads(asr_path.read_text())
    if asr["sha256"] != source["sha256"]:
        raise ValueError(f"{code} ASR对应文件已改变")
    spoken, word_times = "", []
    for segment in asr["segments"]:
        for word in segment["words"]:
            value = chars(word["word"])
            for i, letter in enumerate(value):
                spoken += letter
                word_times.append((word["start"] + (word["end"]-word["start"])*i/len(value),
                                   word["start"] + (word["end"]-word["start"])*(i+1)/len(value)))
    mapped, differences = {}, []
    for op, a, b, c, d in difflib.SequenceMatcher(None, expected, spoken, autojunk=False).get_opcodes():
        if op != "equal":
            differences.append({"kind": op, "expected": expected[a:b], "recognized": spoken[c:d]})
        if b > a and d > c:
            for i in range(a, b):
                j = c + min(d-c-1, int((i-a)*(d-c)/(b-a)))
                mapped[i] = word_times[j]
    if len(mapped) != len(expected):
        raise ValueError(f"{code} 有无实际语音时间的字，需人工核对，停止字幕生成")
    cursor = 0
    # 先按句号/问号分句，长句再按逗号拆；每条最多两行且不密集堆字。
    units = re.findall(r"[^。！？\n]+[。！？]?", text)
    chunks = []
    for unit in units:
        if len(chars(unit)) <= 15:
            chunks.append(unit)
        else:
            chunks.extend(re.findall(r"[^，]+，?", unit))
    for chunk in chunks:
        n = len(chars(chunk))
        if not n:
            continue
        start, end = mapped[cursor][0], mapped[cursor+n-1][1]
        cursor += n
        if start < source["trimStartSeconds"] - 0.04 or end > source["trimEndSeconds"] + 0.04:
            raise ValueError(f"{code} 裁切会剪掉对白")
        final_start = offset + start - source["trimStartSeconds"]
        final_end = offset + min(source["trimEndSeconds"], end + 0.10) - source["trimStartSeconds"]
        events.append({"start": final_start, "end": final_end, "text": chunk, "source": code})
    evidence.append({"source": code, "asrSha256": hashlib.sha256(asr_path.read_bytes()).hexdigest(),
                     "expected": text, "recognized": asr["text"], "differences": differences,
                     "manualDialogueReview": source.get("dialogueReview", "pending"),
                     "humanListeningReview": False})
    offset += source["trimEndSeconds"] - source["trimStartSeconds"]

# 实际词时间相邻时，字幕额外停留不能压到下一条对白；保留20ms间隔。
for previous, following in zip(events, events[1:]):
    previous["end"] = min(previous["end"], following["start"] - 0.02)
    if previous["end"] <= previous["start"]:
        raise ValueError("字幕时间过短，需重新核对实际识别时间")

srt = "\n\n".join(f"{i+1}\n{stamp(e['start'])} --> {stamp(e['end'])}\n{e['text']}" for i,e in enumerate(events)) + "\n"
(out / "E01.srt").write_text(srt)
header = """[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 2
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Dialogue,WenQuanYi Zen Hei,36,&H00FFFFFF,&H00FFFFFF,&H00141414,&H70000000,-1,0,0,0,100,100,1,0,1,2.6,0.6,2,54,54,110,1
Style: Time,WenQuanYi Zen Hei,30,&H00FFFFFF,&H00FFFFFF,&H00141414,&H70000000,-1,0,0,0,100,100,1,0,1,2.2,0,8,48,48,116,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
# 送饭镜头的碗位于画面下沿，仅此镜头抬高字幕，避免再次遮挡吃饭动作。
def caption_margin(event):
    if event["source"] != "C09":
        return 0
    # 最后一句同时有放汤碗动作，须避开比饭碗更高的汤碗轨迹。
    return 400 if event["text"] == "明晚的饭，我俩做。" else 210

rows = [f"Dialogue: 1,{stamp(e['start'],True)},{stamp(e['end'],True)},Dialogue,,0,0,{caption_margin(e)},,{e['text']}" for e in events]
c09_offset = sum(s["trimEndSeconds"]-s["trimStartSeconds"] for s in manifest["sources"][:next(i for i,s in enumerate(manifest["sources"]) if s["id"] == "C09")])
rows.append(f"Dialogue: 1,{stamp(c09_offset,True)},{stamp(c09_offset+2.0,True)},Time,,0,0,0,,几分钟后")
(out / "E01.ass").write_text(header + "\n".join(rows) + "\n")
(root / "audio-review/preview-caption-alignment.json").write_text(json.dumps({"status": "DRAFT_REQUIRES_DIFFERENCE_REVIEW", "duration": offset, "events": events, "sources": evidence, "expectedScriptInjectedIntoASR": False, "humanListeningReview": False}, ensure_ascii=False, indent=2))
print(json.dumps({"duration": offset, "subtitleEvents":len(events), "sourcesWithASRDifferences":[e["source"] for e in evidence if e["differences"]]},ensure_ascii=False))
