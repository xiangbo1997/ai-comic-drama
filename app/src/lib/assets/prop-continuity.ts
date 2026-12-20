import type { ContinuityShot } from "./importance";

const background =
  /背景|角落|远处|虚化|装饰|一闪而过|未入镜|不入镜|不可见|看不清|提到|提及|在画外/u;
const incidental =
  /(?:纸杯|茶杯|水杯|咖啡杯|签字笔|圆珠笔|笔|筷子|餐具|碗碟|纸巾|桌椅|花瓶|盆栽|摆件|背景板|垃圾桶|椅子|靠垫|手机|文件袋|票据袋|工具袋|布袋|塑料袋|文件夹|收纳袋)$/u;
const recognizable =
  /(?:钥匙|怀表|戒指|项链|吊坠|手镯|皮箱|行李箱|武器|玉佩|印章|勋章|徽章|相机|跑车|摩托车)$/u;
const document =
  /(?:合同|证书|账本|收据|回执|回单|票据|遗嘱|接班表|凭证|证明|协议|照片|借条|通知书|记录本|存折|欠条|房产证|登记表|(?:确认|责任|交接|承诺)单)$/u;
const prefixFocus =
  /(?:特写|大近景|聚焦|定格|对准|局部放大|镜头推近)(?:镜头)?[ :]*(?:到|着|在|的是)?(?:手中|掌中|桌上|胸前|手里)?的?[ ]*$/u;
// 顿号枚举共享同一条明确的特写指令，普通动作仍独立判断。
const listedFocus = /(?:特写|聚焦|对准)\s*:\s*(?:[^、:]{1,50}、)+\s*$/u;
const suffixFocus =
  /^(?:的?(?:封面|封皮|编号|签名|细节|屏幕|正面|背面|裂痕))?\s*(?:的|被|给)?(?:大?特写|大近景|清晰可见|局部放大|占满画面)/u;
const beforeDetail =
  /(?:关键道具|关键证据|信物|唯一线索|物证|遗物|凶器|罪证|定情|赃物|救命|签认|签署|签完|盖章|核对|撕毁|调包|交接|易主|破损|裂痕|封印|刻着|编号|可读|写着|印着|封上写)(?:的|了|这张|那张|这份|那份|过的|有)?\s*$/u;
const afterDetail =
  /^(?:(?:的|上|中|内|里|背面|正面|封面|表面|页|封皮|是|作为|已|被|又|还|重新|再次|处|旁|侧面|纸面|下方|一角|上面|留下|露出|翻到|写有|写下|打上|[\u3400-\u9fff]{1,3}[栏项])\s*){0,3}(?:关键证据|唯一线索|信物|物证|遗物|凶器|罪证|定情|签认|签署|签名|签下|盖章|撕毁|调包|交接|易主|破损|裂痕|封印|刻着|编号|可读|可辨|写着|印着|显示[「“"『:]|屏幕[:：]|屏显|字迹|字样|撕开|封条|缺口|划痕|断裂)/u;
const spokenOrScreenText =
  /「[^」\n]*」|『[^』\n]*』|“[^”\n]*”|"[^"\n]*"|‘[^’\n]*’/gu;

// 屏幕里的一行字或一张电子单据不单独建实体。真正的纸质原件可在另一镜独立取证。
export function screenContent(name: string, before: string, after: string) {
  if (/(?:手机|电脑|平板|电视|显示器|屏幕|投影仪)$/u.test(name)) return false;
  if (/(?:纸质|纸版|打印的|实体|纸制)\s*$/u.test(before)) return false;
  return (
    /(?:手机|屏幕|平板|电脑|屏上|屏内|页面|荧幕|屏显|屏中|投影)(?:里|上|中|内|显示|展示|打开|翻出|划开|的|是|弹出|出现|查看|看见|亮出|一张|一份|已|正在|有|了|\s){0,8}$/u.test(
      before
    ) ||
    /(?:划开|点开|滑到|切到|滑出|电子版|电子)[^，,。；;！!？?\n]{0,12}$/u.test(
      before
    ) ||
    /^(?:还|仍|正|显示|留|停|出现|呈现|在|放在|亮在|出现在|位于|的|着){0,5}(?:手机|屏幕|平板|屏上|屏内|屏中|画面里显示|页面上)/u.test(
      after
    )
  );
}

export function propContinuity(name: string, shots: readonly ContinuityShot[]) {
  const normalized = (text: string) =>
    text.normalize("NFKC").trim().toLowerCase();
  name = normalized(name);
  if (!name)
    return { priority: 0, count: 0, shots: [] as string[], focused: false };
  const episodes = new Set<string>();
  const seen = new Set<string>();
  let priority = 0;
  for (const [index, shot] of shots.entries()) {
    const explicit = shot.props?.some((p) => normalized(p) === name);
    const important = shot.important?.some((p) => normalized(p) === name);
    const source = normalized(shot.text);
    if (important) priority = 100;
    if (!explicit && !important && !source.includes(name)) continue;
    const text = source
      .replace(/(?:显示|屏幕|屏显)[ \t]*:?[ \t]*(?=[「“"『])/gu, "屏显")
      .replace(spokenOrScreenText, "")
      .replace(/(?:不需要|没有|无需|不做|没|无|非)特写/gu, "");
    let visible = !!important || (!!explicit && !source.includes(name));
    for (const part of text.split(/[，,。；;！!？?\n]/u)) {
      if (
        !part.includes(name) ||
        background.test(part) ||
        /^\s*(?:场次道具|道具为|道具:|对白:)/u.test(part)
      )
        continue;
      let offset = part.indexOf(name);
      while (offset >= 0) {
        const before = part.slice(0, offset);
        const after = part.slice(offset + name.length);
        offset = part.indexOf(name, offset + name.length);
        if (
          screenContent(name, before, after) ||
          (/[a-z0-9_]$/u.test(name) && /^[a-z0-9_]/u.test(after)) ||
          (/[a-z0-9_]$/u.test(before) && /^[a-z0-9_]/u.test(name))
        )
          continue;
        visible = true;
        if (
          prefixFocus.test(before) ||
          suffixFocus.test(after) ||
          listedFocus.test(before)
        )
          priority = Math.max(priority, 85);
        if (
          beforeDetail.test(before) ||
          afterDetail.test(after) ||
          (document.test(name) &&
            /(?:摊开|翻开|亮出|出示|撕开|展开|递交)(?:了|的|这张|这份|一张|一份)?\s*$/u.test(
              before
            ))
        )
          priority = Math.max(priority, 75);
      }
    }
    if (!visible) continue;
    seen.add(shot.id ?? `shot-${index + 1}`);
    const episode =
      shot.episodeId ??
      (shot.id?.includes("/") ? shot.id.split("/")[0] : undefined);
    if (episode) episodes.add(episode);
  }
  // 同集里的拿起、递给、放下通常只需动作描述。跨集复用或有可辨外形的物件才需要连戏。
  if (
    seen.size >= 2 &&
    !incidental.test(name) &&
    (episodes.size >= 2 ||
      recognizable.test(name) ||
      /^(?:深|浅)?[黑白红黄蓝绿紫灰棕金银]色?.{2,}$/u.test(name))
  )
    priority = Math.max(priority, 60);
  return {
    priority,
    count: seen.size,
    shots: [...seen],
    focused: priority >= 75,
  };
}
