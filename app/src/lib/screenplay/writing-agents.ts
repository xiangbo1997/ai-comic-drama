export const WECHAT_FAMILY_WRITING_AGENT = "wechat-older-women-family";
export const COMEDY_WRITING_AGENT = "comedy-misread-reversal";
export const RULES_SUSPENSE_WRITING_AGENT = "rules-suspense";
export const CUTE_KID_WRITING_AGENT = "cute-kid-doted";
export const FANTASY_WRITING_AGENT = "fantasy-power-comeback";

/** 没选编剧方向时显示的名字。 */
export const GENERAL_WRITING_AGENT = "通用编剧";

/** 一种短剧类型。新增类型只在下面登记一项，识别、写作、审稿、分镜、改片段和看片都从这里取。 */
type WritingAgentProfile = {
  id: string;
  name: string;
  description: string;
  audience: string;
  /** 写进创作要求和公开搜索的题材词。 */
  topic: string;
  /** 作者说到这些话时选它。排在前面的类型优先。 */
  words: string;
  /** 光说“不要……”时也算取消它的词。 */
  bare: string;
  /** 项目里选的题材，对应 genre-matrix.ts 的编号。 */
  genres?: readonly string[];
  /** 没有直说类型，但这几样都提到了，也选它。 */
  fits?: readonly RegExp[];
  instructions: readonly string[];
  /** 下面几项说明和通用要求不一样的地方，没填就沿用通用做法。 */
  writing?: string;
  review?: string;
  storyboard?: string;
  /** 改片段、优化提示词、讨论拍法和看片时用。 */
  clip?: string;
  readthrough?: Record<"pictures" | "sound", string>;
  /** 结尾不留钩子的类型，写清怎么收住。 */
  ending?: string;
  /** 反复回到同一个地方，后面照第一次的机位拍。 */
  repeatsPlaces?: boolean;
  /** 写之前先查受众，以及默认查哪些平台。 */
  searchFirst?: boolean;
  platforms?: readonly (
    | "wechat_channels"
    | "xiaohongshu"
    | "douyin"
    | "kuaishou"
  )[];
};

/**
 * 认题材的说法。直接说“……短剧”算，说“写个……”“改成……”也算，
 * 剧情里提到这些词不算。
 */
const genreWords = (names: string) =>
  `(?:${names})[^，]{0,6}(?:短剧|题材|类型)|(?:写|改|换|来|做|想要|创作)[^，]{0,8}?(?:${names})(?:[^，]{0,6}(?:剧(?![情本])|故事(?![线里]))|的?[吧了呢]?(?=$|，))`;

export const WRITING_AGENT_PROFILES = [
  {
    id: WECHAT_FAMILY_WRITING_AGENT,
    name: "视频号·中老年女频家庭伦理",
    description: "服务微信视频号中老年女性观众的现实家庭伦理、养老和亲情题材。",
    audience: "微信视频号，45—65 岁中老年女性为主",
    topic: "女频家庭伦理",
    words: "家庭伦理(?!元素)|(?:婆媳|家长里短)的?(?:短剧|题材|剧(?![情本]))",
    bare: "家庭伦理",
    genres: ["jiating-lunli"],
    fits: [/视频号/u, /银发|中老年|老年女性/u, /女频|女性|婆媳|家庭伦理/u],
    searchFirst: true,
    platforms: ["wechat_channels"],
    instructions: [
      "按已保存的集数、时长和作者必保项组织故事。每集前 3 秒给出可表演的矛盾、发现或冲击性对白，前 15 秒让观众明白谁在争什么。",
      "每集安排人物在压力下主动选择，至少有一场家庭关系的当面冲突或生活选择。相邻各集的冲突要改变利益、关系或行动条件。中段推进，安排一个可见的戏剧高潮。终集前以当前结果引出下一集，终集兑现开篇承诺。",
      "优先写婆媳、夫妻、亲子、照护、饭桌、租房和家务里的利益拉扯，用口语、当面应对和可见后果推进故事。专业信息只保留改变当场选择的必要字段，不能连续用查账、催款、手续或条款解释填集，也不把法律和平台流程当高潮。",
      "事实资料仍需核对金额、权属、账户主体、用途与实际到账，区分借款、担保、联系人和房屋处分权限，正文不要逐笔念账。关键证据先铺垫再回收，审核须引用当前稿，缺少专业依据的内容标为待核对。",
      "写出女性角色各自的利益、决定和代价。用她们如何处理财产、亲情与照护体现成长。",
    ],
    review:
      "本剧是家庭伦理短剧。在通用标准之外核对这几处：冲突是不是家里人当面发生的，争的是谁的利益或选择；有没有连续几场靠查账、手续、条款或流程解释往前推；女性角色是不是自己作决定并承担结果；和解或反击有没有前面的行为作依据。在当前稿里找得到具体原句才列为问题，不因为题材常见、冲突不够激烈扣分。",
    storyboard:
      "本剧是家庭伦理短剧，优先拍人物关系。冲突通过谁先行动、谁被迫回应、谁付出代价、谁改变选择来呈现。关键对白之后优先给有动作的听者反应或关系距离变化。节奏贴近生活，不套用固定快切秒数，让观众看清人物、道具和家庭空间，给能看懂因果的停顿和反应留出时间。",
    clip: "本剧是家庭伦理短剧。表演克制、贴近生活，重点是谁看着谁、谁停住、谁先让开。要紧的话说完，留出听的人的反应。动作用家里常见的事来做，例如放碗、收钱、关门，不加夸张的表情和炫技的镜头。",
  },
  {
    id: COMEDY_WRITING_AGENT,
    name: "搞笑反转短剧",
    description:
      "写 1 到 2 分钟的搞笑短剧。一方反复纠正，另一方总把话照字面听歪，越改越离谱，最后反转。",
    audience: "抖音、快手、视频号上爱看轻松搞笑短视频的观众",
    topic: "搞笑反转短剧",
    bare: "搞笑|喜剧",
    words:
      "搞笑的?反转|反转的?(?:搞笑|喜剧)|(?<![轻悲情漫爱])喜剧(?!效果|元素|成分|色彩|桥段|感|演员)|(?:搞笑|沙雕|爆笑|无厘头|幽默|好笑)的?(?:小?短剧|短片|段子|剧(?![情本])|故事)|误会喜剧|照(?:着)?字面|(?:听|理解)歪|越(?:纠正|改|教)越(?:离谱|歪|错)",
    repeatsPlaces: true,
    ending:
      "这种剧一集讲完就收，结尾不留悬念、危机或没回答的问题。最后先反转，把开头那件小事办成或者让两个人的强弱调换，再用一句短话和一个动作收住。还有下一集时，下一集换一件新事，不在本集末尾预告。",
    clip: "本剧是误会喜剧。荒唐的动作和结果是笑点，不改得合情合理，也不判成穿帮，只看一眼能不能看懂、和拍摄说明写的是不是一样。照做的人始终一本正经，急的是发指令的人。荒唐的结果要在画面里看全，露出后停一下再切。动作里写了“重来”的，道具从完好状态开始，和上一次的损坏接不上是对的。",
    instructions: [
      "先定三样：发指令的人急着办成什么小事，照做的人为什么总会听歪，最后谁拿谁没办法。两边都很认真，笑点来自一本正经地做错，不靠装傻、骂人或旁白解说。角色和题材按作者的来，师傅和学徒、家长和智能音箱、导演和群演都能用。",
      "每次翻车都照着上一句话里的某几个字做，字面上没错，意思全错。例如上一句是“从车门下来”，他就把整扇车门拆下来。写之前先列出原话、被抓住的字和做出来的荒唐画面，上一句里找不到这几个字就重写。纠正的话要像真人着急时说的，同时给下一次留出新的歧义。",
      "一件事重来两到三次，再换下一件。一次纠正加一次翻车约 8 到 10 秒，60 秒左右写两件事，90 到 120 秒写三件事。同一件事里一次比一次离谱，每次错法不同。换事时用一句话带过。",
      "发指令的人火气一级级往上加，每次换一个看得见的动作，例如自信、愣住、拍桌、扶额、哀求，到全片约八成处爆发。照做的人从头到尾表情不变。",
      "爆发后立刻反差，再反转。让大家一直办不成的事，用意想不到的简单办法一次办成，或者两个人的强弱当场调换。反转用前面出现过的人、东西或习惯，开头就埋好。最后一句短话点破谁拿谁没办法，留一个动作或一声当尾巴。单集讲完就收，多集时每集换一件新事。",
      "第一句就下指令，不介绍背景，3 秒内看懂谁要办什么，10 秒内出现第一次翻车。一句话一般不超过 20 个字，照做的人每次只说一句。不解释笑点。",
      "两边不在同一个地方时，例如书房和屏幕里的戏，每切一次就另起一场，场号连续，一场只有一组动作和一句话，约 4 到 6 秒。同一个地方的场头除编号外逐字一样。两边在同一个地方时写在一场里。每次重来，动作行开头写“重来”和什么东西恢复原样，例如“重来，车门完好”，衣服和站的位置不变。看镜头说话、换成特别的嗓音，都写在动作行里。",
      "正文最后单独一行以“制作注：”开头，用这一行写清哪几场要打“第几次”的字、哪些被听歪的字要放大、音乐在哪里停。其他地方不写字幕和剪辑说明。",
      "荒唐的画面要一眼看懂，一个镜头拍得完，没有人受伤。不拿长相、残疾、地域、性别取笑。",
    ],
    writing:
      "作者选了“搞笑反转短剧”，按这个方向的写法组织故事。它和其他写作要求冲突时这样办：人物可以一直不成长，用火气一级级加和结尾强弱调换，代替成长、两难和沉重的代价。同一种误会重来几次是故意的，每次结果更离谱，不合并。来回切同一个地方也是故意的，不合并场次。荒唐的结果不用符合现实，误会的来由必须说得通。结构里要填的目标、弱点、变化和代价照样填，写成执着的小目标、较真的毛病、情绪变化和丢掉的面子。返回格式、集数、时长、作者的必保和禁止内容、事实核对和安全要求不变。",
    review:
      "作者选了“搞笑反转短剧”，按误会喜剧来审。这些不算问题：人物没有成长，没有沉重的代价，同一件事重来几次，来回切同一个地方，荒唐的结果不合常理，单集结尾没有留悬念。人物看情绪有没有一级级变化，阻力看听歪的人是不是一直认真，情绪看爆发和反差。这些才要改：某次翻车在上一句话里找不到被听歪的字；后一次没有比前一次更离谱，或者错法重复；火气没有变化；反转没有前面的铺垫；台词在解释笑点；荒唐的画面一个镜头看不懂；重来时没有写东西恢复原样；同一个地方的场头写法不一样；画面会让人受伤或取笑弱者。建议改法时保留重来的次数，不要求合并。作者的必保和禁止内容、事实和安全照常审。",
    storyboard:
      "本剧是误会喜剧，同一个地方会反复出现。只有一组动作和一句话的场次用一个镜头拍完，动作和台词放在同一镜，约 4 到 6 秒。有 firstTake 时，它是这个地方第一次的拍法，机位、景别、灯光和人物开始的位置都照它来，只换这次的荒唐动作。动作里写了“重来”的，道具和环境从完好状态开始，不接上一次的损坏。荒唐的结果用全景或中景一次看全，照做的人表情始终认真，笑点露出后 pauseMs 留 500 左右再切。发指令的人用固定机位近景，每次的情绪动作要看得清。全片只在爆发那一下慢慢推近。动作写了看镜头时才看镜头。",
    readthrough: {
      pictures:
        "这是误会喜剧，只看可见的动作和画面。每次重来，荒唐的结果一眼看得懂吗？一次比一次离谱吗？结尾谁占了上风？误会的来由在台词里，看不出来不算缺口。只有画面看不懂或没有变得更离谱时，才给出补动作的建议。",
      sound:
        "这是误会喜剧，只听台词和声音。谁要谁办什么事？纠正的人是不是越来越急？最后谁拿谁没办法？荒唐的结果在画面里，听不出来不算缺口。只有听不懂要办什么事或结尾谁赢了时，才给出补台词的建议。",
    },
  },
  {
    id: RULES_SUSPENSE_WRITING_AGENT,
    name: "规则怪谈悬疑",
    description:
      "写规则怪谈、悬疑和推理短剧。规则和线索先摆出来，观众跟着猜，生路藏在已经说过的话里。",
    audience: "抖音、快手、视频号上爱看悬疑、推理和怪谈的观众",
    topic: "规则怪谈悬疑短剧",
    words: genreWords("规则怪谈|怪谈|无限流|悬疑|推理|探案|惊悚|恐怖|灵异"),
    bare: "规则怪谈|怪谈|悬疑",
    genres: ["guize-guaitan"],
    repeatsPlaces: true,
    instructions: [
      "先定四样：主角被困在什么地方或什么事里，几条规则或几条线索，违反或猜错会怎样，真相是什么。先写真相，再倒着把线索放回前面的场次。没有怪谈规则的普通悬疑，把下面说的规则换成线索。",
      "规则要在用到之前完整亮出来，观众能自己推。一次给两到四条，每条不超过 15 个字，写在看得见的东西上，例如门背后的纸、电梯里的告示，并由人物念出来。规则之间可以互相矛盾，矛盾本身就是线索。",
      "生路只能来自已经亮出的规则和前面出现过的东西：字面上的漏洞、两条规则的先后、谁写的、哪一条是假的。不临时加规则救场，不靠梦醒、巧合或突然出现的高人。",
      "违反规则的下场要早早让观众看到一次，第一集就要有。用结果吓人，例如灯灭再亮时人不见了，椅子还在晃，不拍伤口。",
      "主角靠观察和选择往前走。每一步写清他看见什么、怎么想到、冒什么险去试。他可以猜错一次，并为此付出代价。同伴各有想法，至少一个人的说法后来证明有问题。",
      "每集解开一条规则或一个疑点，再带出一个新的。新疑点要从刚解开的结果里长出来。反转要能让观众回想起前面看过的画面。终集把欠着的问题都答完。",
      "第一句就说出不对劲的事，不介绍背景。人物说话压低、短，不把推理讲成长篇。关键推断用动作带出来，例如把两张纸叠在一起对着光看。",
    ],
    review:
      "本剧是规则怪谈悬疑短剧。在通用标准之外核对这几处：破局用到的规则或线索，前面有没有亮出来过；有没有临时加规则、靠巧合或突然来人救场；违反规则的下场有没有让观众看到；规则前后有没有自相矛盾而又没当成线索；这一集有没有解开一处；反转能不能指回前面的原句。把还没揭晓的疑点记成伏笔，不当成缺漏，终集仍没有答案才算问题。规则原文重复出现是为了让观众记住，不按重复扣分。",
    storyboard:
      "本剧是规则怪谈悬疑短剧。规则和关键线索单独给一个看得清的镜头，停够念完的时间。不对劲的地方先让观众在画面里看到，再拍人物发现。有 firstTake 时，它是这个地方第一次的拍法，机位和景别照它来，只改这次不一样的那一处，让观众看出变化。紧张靠固定机位、慢慢推近和停顿，不连着快切。光线暗也要看得清脸和关键东西。",
    clip: "本剧是规则怪谈悬疑短剧。气氛靠安静、停顿和一处不对劲的细节，不靠尖叫和晃动的镜头，也不拍伤口。不对劲的东西是故意的，不改正常，也不判成穿帮，看它和拍摄说明写的是不是一样。人物的害怕收着演，例如屏住气、手停在门把上。画面暗也要看得清脸和关键东西。规则的文字后期加，画面里留出位置。",
    readthrough: {
      pictures:
        "这是规则怪谈悬疑短剧，只看可见的动作和画面。能看出哪里不对劲吗？违反规则会怎样看得出来吗？主角是不是自己发现并动手去试？规则的内容在台词里，看不出来不算缺口，还没揭晓的真相也不算。只有看不懂发生了什么时，才给出补动作的建议。",
      sound:
        "这是规则怪谈悬疑短剧，只听台词和声音。规则或线索听得清吗？主角为什么这样做听得懂吗？这一集解开了什么，还留着什么？故意留到后面的疑点不算缺口。只有听不懂规则或推断时，才给出补台词的建议。",
    },
  },
  {
    id: CUTE_KID_WRITING_AGENT,
    name: "萌宝团宠",
    description:
      "写萌宝和团宠短剧。孩子有一项让人服气的本事，大人各有各的护短方式，先做了事再被偏爱。",
    audience: "抖音、快手、视频号上爱看萌娃、亲情和治愈故事的观众",
    topic: "萌宝团宠短剧",
    words: genreWords("萌宝|团宠|萌娃|奶团子"),
    bare: "萌宝|团宠|萌娃",
    genres: ["mengbao-tuanchong"],
    instructions: [
      "先定三样：孩子几岁、有哪一项超出年龄的本事，护着孩子的大人各是谁，谁不信或不喜欢这个孩子。本事只给一项，例如认药、记路、听得懂动物，写清它管用和不管用的时候。",
      "先让观众看见孩子做了什么，再写大人护短。孩子悄悄留了半块饼、认出了药味、记得谁怕冷，都算。没有前因的夸和宠不写。",
      "每个大人宠孩子的办法不一样，从性格来：冷脸的嘴上嫌弃，手上把伞往孩子那边偏；话多的到处炫耀；严厉的悄悄改了规矩。遮掉名字也分得出是谁。",
      "孩子说话像孩子。句子短，不超过 12 个字，用孩子知道的东西打比方，会害怕、会犯错、会想家。不说大人的道理，不替大人做感情决定，不耍心机。笑点和感动来自孩子的认真。",
      "每集写一件孩子参与的小事，有一到两处被偏爱的瞬间，一次外人的怀疑。怀疑的人看到孩子做成了才改口，护短的人用行动站出来，不靠一群人轮流夸。",
      "孩子的本事解决眼前的事，大人承担危险和后果。孩子不单独去冒险，不受伤、不挨打挨骂取乐，不拍哭着求人的长镜头。委屈点到为止，很快有人接住。",
      "结尾停在一个新的牵挂上，例如孩子的来历、谁在找孩子、大人瞒着的一件事。终集给孩子一个安稳的去处。",
    ],
    review:
      "本剧是萌宝团宠短剧。在通用标准之外核对这几处：每次护短前有没有看得见的原因；几个大人的宠法是不是分得开；孩子的话像不像这个年龄说的；孩子的本事有没有超出写明的范围；危险是不是由大人承担。孩子受伤、挨打、被羞辱取乐的画面必须改掉。温馨的日常有推进就不算拖，孩子没有沉重的成长代价也不算问题。",
    storyboard:
      "本剧是萌宝团宠短剧。拍孩子时机位放到孩子的高度，不从上往下拍。大人和孩子说话时蹲下或坐下，同框时看得出身高差别。孩子做成一件事，分开拍手上的动作、结果和大人的反应。偏爱落在一个动作上，给它一个近景，例如把外套披过来。光线暖，镜头动得慢。",
    clip: "本剧是萌宝团宠短剧。孩子的动作要符合年龄，小步、双手捧东西、仰头看人，一次只做一件事。表情自然，不要大人的神态。大人的关心用一个小动作演出来。不加孩子摔倒、受伤、独自靠近危险东西的动作。看片时先看孩子的脸、年龄和身高有没有变。",
  },
  {
    id: FANTASY_WRITING_AGENT,
    name: "玄幻异能逆袭",
    description:
      "写玄幻、修仙和都市异能短剧。能力先立规矩再用，用看得见的奇观当众翻盘，每次变强都有代价。",
    audience: "抖音、快手、番茄等平台上爱看玄幻、异能和升级故事的观众",
    topic: "玄幻异能逆袭短剧",
    words: genreWords("玄幻|修仙|仙侠|修真|异能|超能力|灵气复苏"),
    bare: "玄幻|修仙|仙侠|异能",
    genres: ["xuanhuan", "yineng"],
    instructions: [
      "先定主角的一种能力，写清三件事：能做什么、不能做什么、用一次付出什么。第一集用一个动作演给观众看，不用旁白讲设定。全剧只围绕这一种能力往深里写，不一路换新本事。",
      "主角开始被看低，要有具体的事和具体的人，例如大比前被划掉名字，不靠路人轮流羞辱。对手有自己想要的东西，也有真本事。",
      "翻盘靠能力规则里没人想到的用法，或者主角肯付别人不肯付的代价。观众事先见过这条规则。不临时加设定，不突然觉醒更强的本事，不靠前辈出手或法宝从天而降。",
      "变强要看得见、数得清：说出境界或能做到的事，和上一次比差在哪里，由在场的人用反应确认。每次变强都留下代价，例如头发白了一缕、欠下一笔债、多了一个仇人，后面要用上。",
      "奇观要拍得出来。每集设计一处主要的能力画面，写清从哪里起、变成什么、碰到什么、留下什么。都市异能放在电梯、菜市场、写字楼这类平常地方，让奇怪和平常碰在一起。",
      "打斗是两个人在争一样东西，写清谁抢先、谁改主意，两三个来回就分出结果，不写连串招式名。一集只让一个层次的对手落败，更强的人留在后面露出一点。",
      "专门的名词一集不超过三个，第一次出现就用动作或一句短话讲明白。台词说人话，不用半文半白的长句。",
    ],
    review:
      "本剧是玄幻异能逆袭短剧。在通用标准之外核对这几处：翻盘用到的能力，前面有没有交代过能做什么和代价；有没有临时加设定、突然变强或别人代打；变强有没有具体的表现和旁人的反应；代价后来有没有起作用；对手除了看不起主角还有没有自己的目的；名词是不是听得懂。法术、异兽和不合常理的能力是题材设定，不按现实判错，只看和本剧写过的规则是否一致。",
    storyboard:
      "本剧是玄幻异能逆袭短剧。能力出现时分开拍：起手的动作、生效的样子、碰到东西后的结果、旁人的反应，一镜只做其中一件。同一种能力每次的颜色、形状和从哪里发出都一样。大场面先用远景交代大小，里面放一个人作对比，再切近景。打斗每镜一个动作，写清谁打到谁、停在哪里。变强的前后用同样的机位各拍一次。",
    clip: "本剧是玄幻异能逆袭短剧。能力的光和形状写具体，写清颜色、从哪里发出、往哪里去、碰到什么后怎样，不写“强大的气场”“华丽的特效”。同一种能力和前面几段的样子一致。一段只放一处主要特效，人的脸和动作要看得清，不被光盖住。不合常理的能力是设定，不判成穿帮，看它的样子和结果是不是和拍摄说明一样。",
    readthrough: {
      pictures:
        "这是玄幻异能逆袭短剧，只看可见的动作和画面。能力做了什么、结果怎样看得懂吗？谁占了上风，主角付出了什么看得出来吗？能力的名字和规则在台词里，看不出来不算缺口。只有看不懂结果或输赢时，才给出补动作的建议。",
      sound:
        "这是玄幻异能逆袭短剧，只听台词和声音。主角要争什么，对手为什么不让，听得懂吗？能力有什么限制听得出来吗？能力的样子在画面里，听不出来不算缺口。只有听不懂在争什么或规则时，才给出补台词的建议。",
    },
  },
] as const satisfies readonly WritingAgentProfile[];

export type WritingAgentId = (typeof WRITING_AGENT_PROFILES)[number]["id"];

export function getWritingAgentProfile(
  id?: string
): (WritingAgentProfile & { id: WritingAgentId }) | undefined {
  return WRITING_AGENT_PROFILES.find((profile) => profile.id === id);
}

export type WritingAgentStage = "writing" | "review" | "storyboard" | "clip";

/** 没有专门要求的编剧方向返回空串，原有提示词不变。 */
export function writingAgentGuidance(
  id: string | undefined,
  stage: WritingAgentStage
) {
  return getWritingAgentProfile(id)?.[stage] ?? "";
}

/** 作者明确要用没有专门写法的类型。 */
export const GENERAL_WRITING_AGENT_ID = "general";
export const WRITING_AGENT_CHOICES = [
  ...WRITING_AGENT_PROFILES.map(({ id }) => id),
  GENERAL_WRITING_AGENT_ID,
] as const;
export type WritingAgentChoice = (typeof WRITING_AGENT_CHOICES)[number];

/** 各类型的题材词，公开搜索时可以带上。 */
export const WRITING_AGENT_TOPIC_WORDS = WRITING_AGENT_PROFILES.map(
  ({ bare }) => bare
).join("|");

const matchers = WRITING_AGENT_PROFILES.map(({ id, words, bare }) => ({
  id,
  asked: new RegExp(words, "u"),
  refused: new RegExp(
    `(?:不要|不想|不写|不是|不用|别|避免|拒绝|禁止)[^，]{0,8}?(?:${words})|(?:不要|不想|别)再?(?:${bare})`,
    "gu"
  ),
}));
// 有题材但还没有专门编剧的说法。只认“写个……短剧”“改成……”这类要求，剧情里提到的不算。
const OTHER = new RegExp(
  genreWords(
    "甜宠|言情|爱情|恋爱|霸总|古装|武侠|科幻|末世|重生|复仇|逆袭|战神|神豪|职场|校园|年代|谍战|历史|都市|励志|虐恋|现实"
  ) + "|正剧|通用编剧",
  "u"
);
const SWITCH = /改成|换成|改为|换为|改写成|改做|变成/u;

/** 按先后逐句看作者说的话，以最后说的类型为准。没提过类型时返回 undefined。 */
export function askedWritingAgent(
  context: string
): WritingAgentChoice | undefined {
  let current: WritingAgentChoice | undefined;
  for (const line of context.split(/[\n。！？!?；;]/u)) {
    const pick = (text: string): WritingAgentChoice | undefined => {
      const found = matchers.find(({ asked, refused }) =>
        asked.test(text.replace(refused, ""))
      );
      return (
        found?.id ?? (OTHER.test(text) ? GENERAL_WRITING_AGENT_ID : undefined)
      );
    };
    const changed = line.match(SWITCH);
    const target = changed && "改成" + line.split(SWITCH).at(-1);
    const next = (target && pick(target)) || pick(line);
    if (next) current = next;
    else if (
      matchers.some(
        ({ id, refused }) => id === current && line.search(refused) >= 0
      )
    )
      current = GENERAL_WRITING_AGENT_ID;
  }
  return (
    current ??
    WRITING_AGENT_PROFILES.find(
      (profile) =>
        "fits" in profile && profile.fits.every((part) => part.test(context))
    )?.id
  );
}

/** 项目里选的题材，编号或作者自己填的都行。 */
export function genreWritingAgent(genre = "") {
  return (
    WRITING_AGENT_PROFILES.find(
      (profile) =>
        "genres" in profile &&
        (profile.genres as readonly string[]).includes(genre)
    )?.id ?? audienceProfile(`写个${genre}短剧`)?.id
  );
}

export function audienceProfile(context: string) {
  return getWritingAgentProfile(askedWritingAgent(context));
}

type BriefAgent = {
  audience: string;
  requirements: string;
  writingAgentId?: WritingAgentChoice;
};
/** 这次创作用哪种编剧。旧任务没有记录时，从受众和要求里认。 */
export function briefWritingAgent(brief: BriefAgent) {
  return brief.writingAgentId
    ? getWritingAgentProfile(brief.writingAgentId)
    : audienceProfile(brief.audience + "\n" + brief.requirements);
}

/** 把作者最后说的类型记进创作要求。换了类型，原来那一类的受众不再沿用。 */
export function withAskedWritingAgent<T extends BriefAgent>(
  brief: T,
  said: string,
  asked = askedWritingAgent(said)
): T {
  if (!asked) return brief;
  const profile = getWritingAgentProfile(asked);
  const former = audienceProfile(brief.audience ?? "");
  const stale = !!former && former.id !== asked;
  const next = { ...brief, writingAgentId: asked };
  if (!profile) return stale ? { ...next, audience: "大众现实向" } : next;
  const own =
    stale ||
    brief.audience === "大众现实向" ||
    !!profile.fits?.every((part) => part.test(said));
  const regions = profile.searchFirst
    ? new Set(said.match(/乡镇|县城|农村|下沉/gu))
    : [];
  return {
    ...next,
    audience: [
      ...new Set([
        ...(own ? [profile.audience, profile.topic] : [profile.topic]),
        ...regions,
        ...(own ? [] : [brief.audience]),
      ]),
    ]
      .join("，")
      .slice(0, 100),
  };
}
