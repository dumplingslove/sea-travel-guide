/**
 * 旅行站单一注册表（SSOT，2026-12-26 架构改造）
 *
 * 背景：城市/行程段此前散落在十几处硬编码表里（data.ts cities、planner 五段、
 * META_BY_ZH、cityCoords、StickyMapBar zhToId、预订页三处城市表……），
 * 新增广州时漏任何一处症状都是「某页空白/整城消失」，且多为静默过滤、
 * 后台数据查不出来（见 travel-site-builder skill 第 5/8 节广州教训）。
 *
 * 规则：
 * - 新增城市 = 在 CITY_REGISTRY 加一条（+ 内容数据：目录条目/图片/口碑），
 *   下面所有派生表自动跟上，不许再去各文件手加城市名。
 * - 新增行程段 = 在 SEGMENT_REGISTRY 按顺序加一条（+ planner 转场文案），
 *   timeline 生成/日历/段卡按注册表段序通用 lay，不许再写死段序。
 * - 本文件零依赖（不 import 任何模块），任何层都可安全引用，不成环。
 * - 未注册城市出现在数据里时，消费方必须可见报错（console.error/warn
 *   写明城市名），禁止静默过滤——静默过滤正是广州两次消失的根源。
 */

export type CityRegion = "sea" | "korea" | "china" | "home";

export interface CityRegistryEntry {
  /** 中文名（全站主键，目录条目 city 字段与之逐字一致） */
  zh: string;
  /** 英文 id（slug/地图/坐标键） */
  id: string;
  en: string;
  countryZh: string;
  /** 主机场三字码（航班腿代码用） */
  airport: string;
  /** 市中心坐标 WGS84 [lat, lng] */
  coords: [number, number];
  region: CityRegion;
  /** 目录主题色（GuideApp accents 派生自此） */
  accent?: string;
  /** 目录城市顺序（data.ts cities / 预订页 ALL_CITIES 派生；无此字段=不进目录） */
  catalogOrder?: number;
  /** 每日摘要回退城市顺序（DailyDigestBanner FALLBACK_CITIES 派生） */
  digestOrder?: number;
  /** 预订决策汇总回退城市顺序（BookingStatusSummary ALL_CITIES 派生；
   *  与目录顺序仅曼谷/清迈互换，历史口径保留不擅自改序） */
  summaryOrder?: number;
  /** 预订页固定城市顺序（BookingsPage planCities 固定部分派生） */
  bookingOrder?: number;
  /** 东南亚行程页收录（SEA_CITY_ZH 派生：新加坡亲子段 + 夫妻段实际选城） */
  seaPage?: boolean;
}

export const CITY_REGISTRY: CityRegistryEntry[] = [
  { zh: "新加坡", id: "singapore", en: "Singapore", countryZh: "新加坡", airport: "SIN", coords: [1.3521, 103.8198], region: "sea", accent: "#a83748", catalogOrder: 1, summaryOrder: 1, digestOrder: 1, bookingOrder: 1, seaPage: true },
  { zh: "普吉", id: "phuket", en: "Phuket", countryZh: "泰国", airport: "HKT", coords: [7.8804, 98.3923], region: "sea", accent: "#18877f", catalogOrder: 2, summaryOrder: 2, digestOrder: 2, seaPage: true },
  { zh: "清迈", id: "chiangmai", en: "Chiang Mai", countryZh: "泰国", airport: "CNX", coords: [18.7883, 98.9853], region: "sea", accent: "#a66c25", catalogOrder: 3, summaryOrder: 4, digestOrder: 4, seaPage: true },
  { zh: "曼谷", id: "bangkok", en: "Bangkok", countryZh: "泰国", airport: "BKK", coords: [13.7563, 100.5018], region: "sea", accent: "#0c7890", catalogOrder: 4, summaryOrder: 3, digestOrder: 3, seaPage: true },
  { zh: "首尔", id: "seoul", en: "Seoul", countryZh: "韩国", airport: "ICN", coords: [37.5667, 126.9783], region: "korea", accent: "#5b4a9e", catalogOrder: 5, summaryOrder: 5, digestOrder: 5, bookingOrder: 2 },
  { zh: "槟城", id: "penang", en: "Penang", countryZh: "马来西亚", airport: "PEN", coords: [5.4141, 100.3288], region: "sea", accent: "#ad5833", catalogOrder: 6, summaryOrder: 6 },
  { zh: "吉隆坡", id: "kualalumpur", en: "Kuala Lumpur", countryZh: "马来西亚", airport: "KUL", coords: [3.139, 101.6869], region: "sea", accent: "#405d82", catalogOrder: 7, summaryOrder: 7 },
  { zh: "胡志明市", id: "hochiminh", en: "Ho Chi Minh City", countryZh: "越南", airport: "SGN", coords: [10.8231, 106.6297], region: "sea", accent: "#a0443d", catalogOrder: 8, summaryOrder: 8 },
  { zh: "富国岛", id: "phuquoc", en: "Phu Quoc", countryZh: "越南", airport: "PQC", coords: [10.227, 103.9639], region: "sea", accent: "#287a6d", catalogOrder: 9, summaryOrder: 9 },
  { zh: "广州", id: "guangzhou", en: "Guangzhou", countryZh: "中国", airport: "CAN", coords: [23.1291, 113.2644], region: "china", accent: "#b3541e", catalogOrder: 10, summaryOrder: 10, digestOrder: 6, bookingOrder: 3 },
  { zh: "北京", id: "beijing", en: "Beijing", countryZh: "中国", airport: "PEK", coords: [39.9042, 116.4074], region: "china", accent: "#8a3324" },
  { zh: "西安", id: "xian", en: "Xi'an", countryZh: "中国", airport: "XIY", coords: [34.3416, 108.9398], region: "china", accent: "#6b5b2e" },
  /* 西雅图市中心坐标（非 SEA 机场，2026-10-14 订正：机场坐标只留 airportCoords） */
  { zh: "西雅图", id: "seattle", en: "Seattle", countryZh: "美国", airport: "SEA", coords: [47.6062, -122.3321], region: "home" },
];

export const CITY_BY_ZH: ReadonlyMap<string, CityRegistryEntry> = new Map(
  CITY_REGISTRY.map((c) => [c.zh, c]),
);

/** 中文名 → 城市 id（cityCoords.CITY_ID_BY_ZH 派生自此） */
export const CITY_ID_BY_ZH: Record<string, string> = Object.fromEntries(
  CITY_REGISTRY.map((c) => [c.zh, c.id]),
);

/** 城市 id → 坐标（cityCoords.CITY_COORDS 派生自此） */
export const CITY_COORDS_BY_ID: Record<string, [number, number]> =
  Object.fromEntries(CITY_REGISTRY.map((c) => [c.id, c.coords]));

/** 中文名 → 机场三字码（plannerSchedule / planner-logic 派生自此） */
export const AIRPORT_CODE_BY_ZH: Record<string, string> = Object.fromEntries(
  CITY_REGISTRY.map((c) => [c.zh, c.airport]),
);

function byOrder(key: "catalogOrder" | "digestOrder" | "bookingOrder" | "summaryOrder"): string[] {
  return CITY_REGISTRY.filter((c) => c[key] != null)
    .sort((a, b) => (a[key] as number) - (b[key] as number))
    .map((c) => c.zh);
}

/** 目录城市（data.ts cities 同源） */
export const catalogCitiesZh = (): string[] => byOrder("catalogOrder");
/** 预订决策汇总回退城市（BookingStatusSummary ALL_CITIES 同源） */
export const summaryCitiesZh = (): string[] => byOrder("summaryOrder");
/** 每日摘要无保存行程时的回退城市 */
export const digestCitiesZh = (): string[] => byOrder("digestOrder");
/** 预订页固定城市（与 planner 段城市合并成 planCities） */
export const bookingFixedCitiesZh = (): string[] => byOrder("bookingOrder");

/** 目录主题色 zh → accent */
export const cityAccentsZh = (): Record<string, string> =>
  Object.fromEntries(
    CITY_REGISTRY.filter((c) => c.accent).map((c) => [c.zh, c.accent as string]),
  );

export interface SegmentRegistryEntry {
  /** 段 id（plan.trip / timeline.days[].seg 的键，改名=数据迁移，慎改） */
  id: string;
  label: string;
  sub: string;
  mode: string;
  note: string;
  /** 本段城市（中文名）；couple 段为空数组、城市由 wz 向导动态决定 */
  cities: string[];
  /** 现行规划缺省天数（planner 初始值；旧保存缺省口径见 normalizeTripDays） */
  defaultDays: number;
  /** 是否可在 planner 里调天数 */
  editable: boolean;
  /** 是否允许 0 天（段取消但保留在模型里，如首尔只转机不住宿） */
  allowZero?: boolean;
  /** 日历色块颜色 */
  color: string;
  /** 日历格主标城市文案 */
  calendarCity: string;
  /** planner 段卡是否带「选城市」入口（couple 段） */
  cta?: boolean;
}

/**
 * 行程段注册表（顺序即行程顺序）。
 * 2026-12-26 计划变更：分开行动后两路去广州汇合（guangzhou 段 12-28–01-01
 * 共 5 天含转场日、住 4 晚），首尔住宿取消、只在 01-01 转机（seoul 段 0 天）。
 * 旧保存没有 guangzhou 键时按 0 天处理，旧日期逐日不变（兼容脚本验证）。
 */
export const SEGMENT_REGISTRY: SegmentRegistryEntry[] = [
  {
    id: "beijing1", label: "北京", sub: "陪父亲＋倒时差（带娃）", mode: "🏠 家庭",
    note: "11/28落地北京；末段飞新加坡（日期随天数自动算）",
    cities: ["北京"], defaultDays: 7, editable: true,
    color: "#3b82f6", calendarCity: "北京",
  },
  {
    id: "singapore", label: "新加坡", sub: "亲子段（2大1小＋岳父母）", mode: "👨‍👩‍👧 亲子慢节奏",
    note: "每天最多 2 个大点，中午留午睡",
    cities: ["新加坡"], defaultDays: 5, editable: true,
    color: "#22c55e", calendarCity: "新加坡",
  },
  {
    id: "couple", label: "夫妻东南亚", sub: "", mode: "⚡ 特种兵",
    note: "岳父母带娃回西安，你俩继续东南亚",
    cities: [], defaultDays: 9, editable: true, cta: true,
    color: "#f59e0b", calendarCity: "夫妻东南亚",
  },
  {
    id: "split", label: "分开行动", sub: "你→北京 · 老婆→西安", mode: "🏠 家庭",
    note: "从曼谷分开：你飞北京、老婆一人飞西安（Dylan 已在西安跟姥姥姥爷住）；分开行动结束后两路同日飞广州汇合",
    cities: ["北京", "西安"], defaultDays: 8, editable: true,
    color: "#8b5cf6", calendarCity: "北京/西安",
  },
  {
    id: "guangzhou", label: "广州", sub: "全家汇合 · 住4晚", mode: "👨‍👩‍👧‍👵 全家",
    note: "12-28 两路抵达汇合（北京组＋西安组）；01-01 广州飞首尔转机回西雅图，首尔不住宿",
    cities: ["广州"], defaultDays: 5, editable: true, allowZero: true,
    color: "#ea580c", calendarCity: "广州",
  },
  {
    id: "seoul", label: "首尔", sub: "转机（住宿已取消）", mode: "✈️ 转机",
    note: "首尔住宿已取消：01-01 广州→仁川转机接 AS120 回西雅图；天数 0 = 不安排住宿、只转机",
    cities: ["首尔"], defaultDays: 0, editable: true, allowZero: true,
    color: "#ec4899", calendarCity: "首尔",
  },
];

export const SEGMENT_BY_ID: ReadonlyMap<string, SegmentRegistryEntry> = new Map(
  SEGMENT_REGISTRY.map((s) => [s.id, s]),
);

/** planner 初始段天数（现行规划口径，云端加载后以云端为准覆盖） */
export const defaultTripDays = (): Record<string, number> =>
  Object.fromEntries(SEGMENT_REGISTRY.map((s) => [s.id, s.defaultDays]));
