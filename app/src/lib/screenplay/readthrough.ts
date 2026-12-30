import { screenplayScenes } from "./scenes";

// 两份材料按原文拆分，镜头、人物表与制作备注均不计入口播。
export function readthrough(text: string, seconds: number, silent = false) {
  const pictures: string[] = [],
    sound: string[] = [],
    notes: string[] = [];
  let count = 0,
    pauses = 0,
    consecutive = 0,
    previous = "",
    turns = 0;
  for (const scene of screenplayScenes(text)) {
    previous = "";
    consecutive = 0;
    turns = 0;
    pictures.push(scene.heading);
    for (const line of scene.text
      .split(/\r?\n/)
      .slice(1)
      .map((x) => x.trim())) {
      if (!line) continue;
      const location = "第" + scene.scene + "场";
      if (/^[△▲]/u.test(line)) {
        pictures.push(line);
        if (/意识到|心如刀割|想起了|感到非常/u.test(line))
          notes.push(location + "，可把心理描写改成表情或动作。");
        pauses += (line.match(/停顿|停了停|沉默/gu) ?? []).length;
        previous = "";
        consecutive = 0;
        turns = 0;
        continue;
      }
      const spoken = line.match(/^([^：:]{1,64})[：:]\s*(.+)$/u);
      if (
        !spoken ||
        /^(?:人物|出场人物|道具|制作注|拍摄注|镜头|时间|地点|字幕|场景|画面|动作|说明)/u.test(
          spoken[1]
        )
      )
        continue;
      if (/^(?:音效|音乐|环境音|声音)/u.test(spoken[1])) {
        sound.push(line);
        continue;
      }
      if (silent) continue;
      sound.push(line);
      const speaker = spoken[1].replace(/[（(].*$/u, "").trim();
      const length =
        spoken[2].match(/[\p{Script=Han}\d]|[A-Za-z]+/gu)?.length ?? 0;
      count += length;
      consecutive = previous === speaker ? consecutive + 1 : 1;
      previous = speaker;
      turns++;
      if (length > 20)
        notes.push(
          location + "，" + speaker + "有一句 " + length + " 字，可试读后拆短。"
        );
      if (consecutive === 4)
        notes.push(
          location + "，" + speaker + "连续说了四句，可以留一次反应。"
        );
      if (turns === 5)
        notes.push(location + "，五轮对白没有动作，可插入人物或道具变化。");
    }
  }
  const usable = Math.max(0, seconds - 0.55 * pauses);
  if (count > Math.floor(usable * 4))
    notes.push("按每秒四字估算，台词已超时，建议压缩。");
  else if (count > Math.floor(usable * 2.5))
    notes.push("慢速朗读可能偏满，请试读长句。");
  return {
    pictures: pictures.join("\n"),
    sound: silent ? "" : sound.join("\n"),
    count,
    notes: [...new Set(notes)],
  };
}
