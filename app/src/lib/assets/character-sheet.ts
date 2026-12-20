export const CHARACTER_SHEET_INTENT = "character-sheet";
// 全剧直接生成的四栏卡可以作为主图入库，布局由服务端媒体来源确定。
export const SERIES_SHEET_SOURCE = "creation_series_sheet";
export const CHARACTER_SHEET_LABEL = "四栏视频角色参考图";
export const CHARACTER_SHEET_RATIOS = ["16:9", "7:4", "3:2", "21:9"] as const;

export const CHARACTER_SHEET_LAYOUT =
  "生成一张横向角色资料卡。四栏从左到右依次为正面头肩特写、正面全身、人物自身左侧严格90度全身、严格背面全身。第一栏从完整头顶到上胸，清楚呈现五官、发际与衣领。右三栏都从头顶到鞋底完整入画，身体尺度相同，头顶和接地线分别对齐，双臂自然下垂，背面不回头。四栏是同一个角色的同一套造型，保持与定妆参考一致的年龄、脸型、发型、体态、服装和配饰。定妆图及人物设定中的取景只用于了解原图，资料卡取景按四栏要求执行。四栏共用连续纯白无缝背景和柔和均匀照明，留白分隔，互不遮挡。无文字、边框、水印或额外人物。";

export const CHARACTER_SHEET_VIDEO_DUTY =
  "四栏均为同一人物的外观资料。左栏参考五官和发型，右三栏参考正面、侧面、背面的身形、服装与配饰。每个镜头中该角色按剧本出镜，使用本镜的背景、构图和动作，禁止复刻白底、分栏或并排人物";
