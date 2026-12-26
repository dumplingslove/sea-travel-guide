import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  loadPlannerPlan,
  readPlannerCache,
  type PlanTimeline,
} from "@/guide/plannerSchedule";
import {
  BEIJING_HOME_FOOD,
  BEIJING_HOSPITAL_FOOD,
  CHINA_DAY_CONTENT,
  GUANGZHOU_DAY_CONTENT,
  GUANGZHOU_FLIGHT_SUMMARY,
  GUANGZHOU_HOTEL_OPTIONS,
  XIAN_STAY_FOOD,
  XIAN_SUPERSEDED,
  type ChinaDayContent,
} from "@/guide/chinaDays";
import { useRecordsData } from "@/pages/records/shared";
import {
  DayBookingsSection,
  DayCityBackup,
  DayResearchSection,
  STOP_ALIASES,
  StopBlock,
  TodayBookedSection,
  cjk,
  groupHotelBookings,
  matchItem,
  norm,
  researchEntryFor,
  toISODate,
  type DayBooking,
  type ResearchEntry,
} from "@/components/ItineraryDayCard";
import { bareName } from "@/bookings/nameMatch";
import { attractions, hotels, restaurants, type Item } from "@/guide/data";
import { parseBookingBody, isVoidBooking, type BookingData } from "@/bookings/bookingTypes";
import { getPlaceImage } from "@/guide/placeMedia";

/**
 * 中国行程页（/china）：北京（两段）+ 西安。
 *
 * 2026-10-21 用户裁决新建本 tab，承载东南亚/韩国行程页不收的北京、西安两城。
 * 日期单一事实源 = 云端 plan.timeline：本页天列表只从 timeline.days 读
 * （usePlanItinerary 的 days 来自 plan.schedule，只含东南亚+首尔段，故本页不用它），
 * 本页只按 ISO 日期挂 chinaDays.ts 的研究内容，不自创日期、不推导段天数。
 * 分组口径：seg=beijing1 → 北京第一段；seg=split 且日期 ≤12-28 → 北京第二段
 * （用户在北京陪父亲，妻子与 Dylan 同日在西安，页面只排用户这条线）。
 * 2026-12-26 计划变更：12-29 北京→西安高铁、12-30 西安→首尔、首尔住 2 晚
 * 全部作废，改为 12-28 晚两路飞广州汇合、广州 4 晚（12-28 威斯汀琶洲、
 * 12-29 长隆熊猫酒店、12-30/31 海心沙英迪格，已选定待订），01-01 广州飞首尔转机回西雅图。
 * 2026-12-26 架构改造后 timeline 有 guangzhou 真段（12-28–01-01）、seoul 段 0 天，
 * 本页优先认真段；旧 timeline（无广州段）仍走 split 尾+seoul 改挂兜底。
 * 12-28 白天仍归北京第二段（通州办证）、晚上抵达广州另起一张卡（转场日双卡）；
 * 西安段只剩长住吃食补充与作废说明静态卡。
 * 北京段定位：住丽水嘉园、陪父亲为主——第一段一家三口慢节奏，
 * 第二段一人陪父亲、全部机动可调。
 */

type SegKey = "bj1" | "bj2" | "xa" | "gz";

const SEG_META: Record<SegKey, { title: string; sub: string }> = {
  bj1: {
    title: "北京 · 第一段",
    sub: "一家三口住丽水嘉园，陪父亲为主，节奏放轻；吃食以老字号小吃为主、看展挑离家近的；段末附「丽水嘉园家门口」日常吃食块（两段通用）",
  },
  bj2: {
    title: "北京 · 第二段",
    sub: "一人回北京陪父亲，以家为中心；同一时段妻子带 Dylan 在西安。下面全是机动项，去不去当天定，不锁死",
  },
  xa: {
    title: "西安 · 长住补充",
    sub: "家人 12-11–12-28 在西安长住的日常吃食档；原 12-29 高铁汇合、12-30 飞首尔计划已作废，改 12-28 晚西安组直飞广州汇合（见广州段）",
  },
  gz: {
    title: "广州 · 全家 4 晚",
    sub: "12-28 晚两路抵达汇合（北京组 CA1379 已选定待订、西安组 HU7857 首选待选，均未出票）：12-28 威斯汀琶洲、12-29 长隆熊猫酒店、12-30/31 海心沙英迪格已选定待订；5 人含奶奶外婆与 2 岁半 Dylan（腰果/开心果过敏），节奏躺平、吃早茶粤菜；01-01 分头飞首尔/北京",
  },
};

interface ChinaEntry {
  iso: string;
  dayNum: number;
  seg: SegKey;
  cityZh: string;
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function entriesFromTimeline(tl: PlanTimeline | undefined): ChinaEntry[] {
  if (!tl?.days) return [];
  const dates = Object.keys(tl.days).sort();
  const out: ChinaEntry[] = [];
  /* 2026-12-26 架构改造：timeline 已有 guangzhou 真段时优先认真段；
     旧 timeline（无广州段、split/seoul 尾巴）保留下面的改挂兜底，
     本机旧缓存/旧保存打开时广州段不消失 */
  const hasGuangzhouSeg = dates.some((iso) => tl.days[iso]?.seg === "guangzhou");
  let gzStarted = false;
  dates.forEach((iso, i) => {
    const d = tl.days[iso];
    if (!d) return;
    if (d.seg === "beijing1") {
      out.push({ iso, dayNum: i + 1, seg: "bj1", cityZh: "北京" });
    } else if (d.seg === "guangzhou") {
      if (!gzStarted && CHINA_DAY_CONTENT[iso]) {
        // 转场日双卡：广州首日白天仍在北京（12-28 上午通州办证），
        // 北京内容按 ISO 日期挂在 chinaDays，晚上飞抵广州另起广州卡
        out.push({ iso, dayNum: i + 1, seg: "bj2", cityZh: "北京" });
      }
      gzStarted = true;
      out.push({ iso, dayNum: i + 1, seg: "gz", cityZh: "广州" });
    } else if (d.seg === "split") {
      if (!hasGuangzhouSeg && iso >= "2026-12-29") {
        // 旧 timeline 兜底改挂：原西安汇合日改广州段（全家已在广州）
        out.push({ iso, dayNum: i + 1, seg: "gz", cityZh: "广州" });
      } else {
        out.push({ iso, dayNum: i + 1, seg: "bj2", cityZh: "北京" });
        if (!hasGuangzhouSeg && iso === "2026-12-28") {
          // 旧 timeline 转场日双卡：白天北京办证、晚上飞抵广州
          out.push({ iso, dayNum: i + 1, seg: "gz", cityZh: "广州" });
        }
      }
    } else if (d.seg === "seoul" && !hasGuangzhouSeg) {
      // 旧 timeline 兜底改挂：首尔住 2 晚作废，这三天全家在广州，
      // 01-01 晚 AS120 仁川→西雅图不变（广州白天飞仁川转机）
      out.push({ iso, dayNum: i + 1, seg: "gz", cityZh: "广州" });
    }
  });
  return out;
}

/** 与 usePlannerTripStops 同模式：本地缓存同步出结果，云端规划到达后刷新 */
const GUANGZHOU_FALLBACK_ENTRIES: ChinaEntry[] = [
  { iso: "2026-12-28", dayNum: 0, seg: "gz", cityZh: "广州" },
  { iso: "2026-12-29", dayNum: 0, seg: "gz", cityZh: "广州" },
  { iso: "2026-12-30", dayNum: 0, seg: "gz", cityZh: "广州" },
  { iso: "2026-12-31", dayNum: 0, seg: "gz", cityZh: "广州" },
  { iso: "2027-01-01", dayNum: 0, seg: "gz", cityZh: "广州" },
];

function useChinaEntries(): { entries: ChinaEntry[]; loading: boolean } {
  const [state, setState] = useState<{ entries: ChinaEntry[]; loading: boolean }>(
    () => {
      try {
        const cached = readPlannerCache();
        const entries = entriesFromTimeline(cached?.plan?.timeline);
        return { entries, loading: entries.length === 0 };
      } catch {
        return { entries: [], loading: true };
      }
    }
  );
  useEffect(() => {
    let alive = true;
    loadPlannerPlan().then((loaded) => {
      if (!alive) return;
      const entries = entriesFromTimeline(loaded?.plan?.timeline);
      /* 2026-12-26 全站审计：未登录/规划未加载时 timeline 为空，广州段整段空白
         （东南亚行程未登录仍有日卡，口径不一致）。兜底按 chinaDays 广州固定日期
         出卡，登录后 timeline 到达即以规划为准覆盖。 */
      setState({ entries: entries.length ? entries : GUANGZHOU_FALLBACK_ENTRIES, loading: false });
    });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

function dateLabel(iso: string): string {
  const [, m, dd] = iso.split("-");
  const wd = WEEKDAYS[new Date(`${iso}T12:00:00`).getDay()];
  return `${Number(m)}月${Number(dd)}日 · ${wd}`;
}

/* 餐饮/提醒同全站口径（2026-10-22 用户要求）：正选先露、备选折叠，不堆文字墙。
 * 正选 = 不带「备选/机动」标记的条目，最多露 3 条；其余全部进折叠区。 */
function FoodList({ food }: { food: string[] }) {
  const primary = food.filter((s) => !/备选|机动/.test(s));
  const backup = food.filter((s) => /备选|机动/.test(s));
  const visible = (primary.length ? primary : food).slice(0, 3);
  const rest = [
    ...(primary.length ? primary : food).slice(3),
    ...(primary.length ? backup : []),
  ];
  return (
    <div className="text-sm text-gray-700 space-y-1 mb-2">
      {visible.map((s, i) => (
        <p key={i}>🍽️ {s}</p>
      ))}
      {rest.length > 0 && (
        <details>
          <summary className="text-xs font-medium text-orange-700 cursor-pointer py-0.5">
            备选吃法还有 {rest.length} 条（点开看）▾
          </summary>
          <div className="space-y-1 mt-1">
            {rest.map((s, i) => (
              <p key={i}>🍽️ {s}</p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function TipsList({ tips }: { tips: string[] }) {
  const visible = tips.slice(0, 2);
  const rest = tips.slice(2);
  return (
    <div className="text-xs text-gray-500 space-y-1">
      {visible.map((s, i) => (
        <p key={i}>💡 {s}</p>
      ))}
      {rest.length > 0 && (
        <details>
          <summary className="cursor-pointer py-0.5 font-medium text-purple-700">
            更多提醒（{rest.length} 条）▾
          </summary>
          <div className="space-y-1 mt-1">
            {rest.map((s, i) => (
              <p key={i}>💡 {s}</p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/* 2026-11-25 用户纠正：页面字太多、没重点，确定的预约才是重点。
 * 玩乐列表与提醒同口径：只露前 2 条，其余折叠，字墙不再直接糊满屏。 */
function FunList({ fun }: { fun: string[] }) {
  const visible = fun.slice(0, 2);
  const rest = fun.slice(2);
  return (
    <div className="text-sm text-gray-700 space-y-1 mb-2">
      {visible.map((s, i) => (
        <p key={i}>🎡 {s}</p>
      ))}
      {rest.length > 0 && (
        <details>
          <summary className="cursor-pointer py-0.5 text-xs font-medium text-teal-700">
            更多安排（{rest.length} 条）▾
          </summary>
          <div className="space-y-1 mt-1">
            {rest.map((s, i) => (
              <p key={i}>🎡 {s}</p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/* 已定预约置顶块：一天的重点先露脸，一行一条（时间＋事项＋地点／订单号），
 * 细节（带什么、怎么约）仍留在下方 fun/tips 里，不删。 */
function FixedList({ fixed }: { fixed: string[] }) {
  return (
    <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 mb-2">
      <p className="text-sm font-bold text-amber-800 mb-1">📌 已定预约</p>
      <div className="space-y-0.5">
        {fixed.map((s, i) => (
          <p key={i} className="text-sm font-semibold text-gray-900">
            {s}
          </p>
        ))}
      </div>
    </div>
  );
}

/* 中国页站块派生（2026-11-25 第二轮：中国页接东南亚主页同一套渲染链）：
 * chinaDays 的 fun/food/fixed 是自由文本串，站名嵌在句首/句中；
 * matchItem 对整句做子串／三字前缀比对，命中目录条目的串成一站 StopBlock，
 * 命中不了的只显示自带文案、不放详情按钮（StopBlock 自带该行为）。
 * 时间 chip：句首 HH:MM 优先，其次上午/下午/晚上/中午词，末了按 fun→上午、
 * food→午餐、fixed→全天回退；句中的营业时间（如 10:30–01:00）不作行程时间。 */
function inferStopTime(text: string, fallback: string): string {
  const m = /^(上午|下午|晚上|中午)?\s*(\d{1,2}:\d{2})/.exec(text.trim());
  if (m) return m[2];
  if (/上午|早上|早晨|早餐/.test(text)) return "上午";
  if (/下午/.test(text)) return "下午";
  if (/晚上|晚间|晚餐/.test(text)) return "晚上";
  if (/中午|午餐/.test(text)) return "中午";
  return fallback;
}

interface DerivedStop {
  item: Item;
  time: string;
  detail: string;
}

/* 句子的主角判定（与 matchItem 的“最长命中”不同）：
 * 一句 fun/food 往往只讲一个地方、顺带提别的店作比较（12-01 洪记句末
 * “不如紫光园”）；matchItem 按最长命中会把这句算成紫光园、标题与正文
 * 对不上。这里取句中最先出现的目录名——主角总在句首附近，比较对象在后。
 * 别名先行、转场守卫随后，均与 matchItem 同口径。 */
function earliestItem(text: string, city: string): Item | undefined {
  const bare = bareName(text);
  const nsAlias = norm(bare);
  for (const [key, target] of STOP_ALIASES) {
    if (nsAlias.includes(norm(key))) {
      const hit = [...attractions, ...restaurants, ...hotels].find(
        (it) => it.city === city && norm(it.name) === norm(target),
      );
      if (hit) return hit;
    }
  }
  if (/机场|航班|飞往|抵达|离境|入住|退房|午睡|收行李|码头集合/.test(bare))
    return undefined;
  const ns = norm(bare);
  let best: Item | undefined;
  let bestIdx = Infinity;
  let bestLen = 0;
  for (const list of [attractions, restaurants, hotels]) {
    for (const it of list) {
      if (it.city !== city) continue;
      const cand = norm(it.name);
      if (cand.length >= 2) {
        const idx = ns.indexOf(cand);
        if (idx >= 0 && (idx < bestIdx || (idx === bestIdx && cand.length > bestLen))) {
          best = it;
          bestIdx = idx;
          bestLen = cand.length;
        }
      }
      const prefix = cjk(cand).slice(0, 3);
      if (prefix.length >= 3) {
        const pidx = ns.indexOf(prefix);
        if (pidx >= 0 && (pidx < bestIdx || (pidx === bestIdx && 3 > bestLen))) {
          best = it;
          bestIdx = pidx;
          bestLen = 3;
        }
      }
    }
  }
  return best;
}

function deriveStops(
  texts: { text: string; fallback: string }[],
  city: string,
): DerivedStop[] {
  const seen = new Set<string>();
  const out: DerivedStop[] = [];
  for (const { text, fallback } of texts) {
    const item = earliestItem(text, city);
    if (!item || seen.has(item.name)) continue;
    seen.add(item.name);
    out.push({ item, time: inferStopTime(text, fallback), detail: text });
  }
  return out;
}

function bookingKind(b: DayBooking): string | null {
  try {
    return parseBookingBody(b.body).bkind;
  } catch {
    return null;
  }
}

function DayCard({
  entry,
  content,
  bookings,
  dayOptions,
  scheduledNames,
  bookedRestNames,
  favRestNames,
}: {
  entry: ChinaEntry;
  content?: ChinaDayContent;
  bookings?: DayBooking[];
  /** 本段可排入的天（只限本城，不许跨城） */
  dayOptions: { day: number; iso: string; label: string }[];
  /** 本段所有天已排的站点原文（供备选清单排除已排项） */
  scheduledNames: Set<string>;
  /** 本段已订餐厅名（小写归一化） */
  bookedRestNames: Set<string>;
  /** 本城已收藏餐厅名（小写归一化） */
  favRestNames: Set<string>;
}) {
  const [backupOpen, setBackupOpen] = useState(false);
  const stops = useMemo(
    () =>
      deriveStops(
        [
          ...(content?.fun ?? []).map((text) => ({ text, fallback: "上午" })),
          ...(content?.food ?? []).map((text) => ({ text, fallback: "午餐" })),
          ...(content?.fixed ?? []).map((text) => ({ text, fallback: "全天" })),
        ],
        entry.cityZh,
      ),
    [content, entry.cityZh],
  );
  const dayBookings = bookings ?? [];
  const hotelGroups = useMemo(
    () =>
      groupHotelBookings(
        dayBookings.filter((b) => bookingKind(b) === "hotel"),
        entry.cityZh,
      ),
    [dayBookings, entry.cityZh],
  );
  const transportBookings = useMemo(
    () => dayBookings.filter((b) => bookingKind(b) === "transport"),
    [dayBookings],
  );
  const bookedRests = useMemo(
    () => dayBookings.filter((b) => bookingKind(b) === "restaurant"),
    [dayBookings],
  );
  const researchEntries = useMemo(
    () =>
      stops
        .map((st) => researchEntryFor(st.item))
        .filter((e): e is ResearchEntry => e !== null),
    [stops],
  );
  /* 时间线站点本身就是已订餐厅时：StopBlock 展开里带确认信息（与主卡同口径） */
  const bookedForStop = (itemName: string): BookingData | undefined => {
    const hit = bookedRests.find((b) => {
      const item = restaurants.find(
        (r) => b.title.includes(r.name) || r.name.includes(b.title),
      );
      if (!item) return false;
      return matchItem(itemName, entry.cityZh, [item])?.name === item.name;
    });
    if (!hit) return undefined;
    try {
      return parseBookingBody(hit.body);
    } catch {
      return undefined;
    }
  };
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 mb-3">
      <div className="flex items-baseline gap-2 flex-wrap mb-1">
        <span className="text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-100 rounded px-1.5 py-0.5">
          D{entry.dayNum}
        </span>
        <span className="font-bold text-gray-900">{dateLabel(entry.iso)}</span>
        <span className="text-xs text-gray-500">{entry.cityZh}</span>
      </div>
      {content && (
        <p className="text-sm font-semibold text-gray-800 mb-2">{content.title}</p>
      )}
      {(() => {
        const withImg = stops
          .map((st) => ({
            name: st.item.name,
            isAttraction: !!getPlaceImage("景点", st.item),
            src:
              getPlaceImage("景点", st.item) ||
              getPlaceImage("餐厅", st.item) ||
              getPlaceImage("酒店", st.item),
          }))
          .filter((c) => c.src);
        const cover =
          withImg.find((c) => c.isAttraction) || withImg[0];
        return cover ? (
          <img
            src={cover.src}
            alt={cover.name}
            loading="lazy"
            className="w-full h-40 sm:h-52 object-cover rounded-xl mb-3"
          />
        ) : null;
      })()}
      <DayCityBackup
        city={entry.cityZh}
        scheduledNames={scheduledNames}
        bookedRestNames={bookedRestNames}
        favRestNames={favRestNames}
        dayOptions={dayOptions}
        open={backupOpen}
        onToggle={() => setBackupOpen((v) => !v)}
      />
      <TodayBookedSection
        hotelGroups={hotelGroups}
        flightLeg={null}
        transportBookings={transportBookings}
        unbookedLeg={null}
        bookedRests={bookedRests}
      />
      {content ? (
        <>
          {content.fixed && content.fixed.length > 0 && (
            <FixedList fixed={content.fixed} />
          )}
          {stops.length > 0 && (
            <div className="mb-2">
              <p className="text-sm font-bold text-gray-800 mb-1">📍 本日地点</p>
              {stops.map((st) => (
                <StopBlock
                  key={st.item.name}
                  stop={{ time: st.time, name: st.item.name, detail: st.detail }}
                  city={entry.cityZh}
                  booked={bookedForStop(st.item.name)}
                />
              ))}
            </div>
          )}
          {content.fun && content.fun.length > 0 && (
            <FunList fun={content.fun} />
          )}
          {content.food && content.food.length > 0 && (
            <FoodList food={content.food} />
          )}
          {content.tips && content.tips.length > 0 && (
            <TipsList tips={content.tips} />
          )}
          {researchEntries.length > 0 && (
            <DayResearchSection entries={researchEntries} />
          )}
        </>
      ) : (
        <p className="text-sm text-gray-500">
          这天暂无专门安排：在{entry.cityZh}以陪伴和休整为主，临时想出门再从本段的机动项里挑。
        </p>
      )}
      {bookings && bookings.length > 0 && (
        <div className="mt-3">
          <DayBookingsSection bookings={bookings} />
        </div>
      )}
    </div>
  );
}

function StaticCard({
  content,
  badge,
  label = "转场日清晨",
  city = "西安",
}: {
  content: ChinaDayContent;
  badge: string;
  label?: string;
  city?: string;
}) {
  return (
    <div className="bg-white border border-dashed border-amber-300 rounded-xl p-4 mb-3">
      <div className="flex items-baseline gap-2 flex-wrap mb-1">
        <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
          {label}
        </span>
        <span className="font-bold text-gray-900">{badge}</span>
        <span className="text-xs text-gray-500">{city}</span>
      </div>
      <p className="text-sm font-semibold text-gray-800 mb-2">{content.title}</p>
      {content.fixed && content.fixed.length > 0 && (
        <FixedList fixed={content.fixed} />
      )}
      {content.food && content.food.length > 0 && (
        <FoodList food={content.food} />
      )}
      {content.fun && content.fun.length > 0 && (
        <FunList fun={content.fun} />
      )}
      {content.tips && content.tips.length > 0 && (
        <TipsList tips={content.tips} />
      )}
    </div>
  );
}

const SEG_TAB_LABEL: Record<SegKey, string> = {
  bj1: "北京一段",
  bj2: "北京二段",
  xa: "西安",
  gz: "广州",
};
const DEFAULT_SEG_KEY = "china-default-seg";

export default function ChinaItinerary() {
  const { entries, loading } = useChinaEntries();
  /* 二级导航（2026-12-26 用户）：段落 tab 切换不用长划；可设默认段，
     打开中国行程默认显示所选段（localStorage 持久化）。 */
  const [defaultSeg, setDefaultSeg] = useState<SegKey | "all">(() => {
    try {
      const v = localStorage.getItem(DEFAULT_SEG_KEY);
      return v === "bj1" || v === "bj2" || v === "xa" || v === "gz" || v === "all"
        ? v
        : "gz";
    } catch {
      return "gz";
    }
  });
  const [activeSeg, setActiveSeg] = useState<SegKey | "all">(() => {
    /* URL ?seg= 优先于默认段，便于分享链接直达某段 */
    try {
      const v = new URLSearchParams(location.search).get("seg");
      if (v === "bj1" || v === "bj2" || v === "xa" || v === "gz" || v === "all") return v;
    } catch { /* ignore */ }
    return defaultSeg;
  });
  const [headerH, setHeaderH] = useState(57);
  useEffect(() => {
    const measure = () => {
      const h = document.querySelector("header.sticky");
      if (h) setHeaderH(Math.ceil(h.getBoundingClientRect().height));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const pickSeg = (k: SegKey | "all") => {
    setActiveSeg(k);
    try {
      const u = new URL(location.href);
      u.searchParams.set("seg", k);
      history.replaceState(null, "", u.toString());
    } catch { /* ignore */ }
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  };
  const makeDefault = (k: SegKey | "all") => {
    setDefaultSeg(k);
    try {
      localStorage.setItem(DEFAULT_SEG_KEY, k);
    } catch {
      /* ignore */
    }
  };
  const { rows: bookingRows } = useRecordsData(["booking"]);
  const { rows: favRows } = useRecordsData(["favorite"]);
  // 本城已收藏餐厅名（小写归一化，供备选清单收藏优先排序，与主卡同口径）
  const favRestNamesByCity = useMemo(() => {
    const out = new Map<string, Set<string>>();
    favRows.forEach((r) => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(r.body || "{}");
      } catch {
        return;
      }
      if (body.type !== "restaurant" || typeof body.city !== "string") return;
      const set = out.get(body.city) ?? new Set<string>();
      set.add(r.title.trim().toLowerCase());
      out.set(body.city, set);
    });
    return out;
  }, [favRows]);
  // 已订记录按日期同步到本页卡片（不写死）：日期在本页某天就挂那天；
  // 早于本页第一天的（去程航班 11-28 出发、11-29 落地北京）挂第一天，
  // 摘要里带真实日期。其余日期（东南亚/首尔段）不属于本页，不挂。
  const bookingsByIso = useMemo(() => {
    const entryIsos = new Set(entries.map((e) => e.iso));
    const firstIso = entries[0]?.iso;
    const out = new Map<string, DayBooking[]>();
    bookingRows.forEach((r) => {
      let bd: ReturnType<typeof parseBookingBody>;
      try {
        bd = parseBookingBody(r.body || "");
      } catch {
        return;
      }
      /* 作废记录（pending_cancel/archived，如 MU853/首尔 JW）不挂日卡「今日已定」 */
      if (isVoidBooking(bd)) return;
      const iso = bd.date ? toISODate(bd.date) : null;
      if (!iso) return;
      /* 酒店按住宿区间逐夜展开（与 buildBookingsByDay 同口径）：英迪格 12-30 入住
         12-31 续住晚也要在当天卡「今日已定」出现，此前只挂入住日 */
      const nightIsos: string[] = [iso];
      if (bd.bkind === "hotel" && bd.dateEnd) {
        const endIso = toISODate(bd.dateEnd);
        if (endIso && endIso > iso) {
          let cur = iso;
          let guard = 0;
          while (guard++ < 62) {
            const d = new Date(`${cur}T12:00:00`);
            d.setDate(d.getDate() + 1);
            cur = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            if (cur >= endIso) break;
            nightIsos.push(cur);
          }
        }
      }
      nightIsos.forEach((nightIso, nightIdx) => {
        let target: string | null = entryIsos.has(nightIso) ? nightIso : null;
        if (target == null && nightIdx === 0 && firstIso && nightIso < firstIso) target = firstIso;
        if (target == null) return;
        const list = out.get(target) || [];
        list.push({ day: 0, title: r.title, body: r.body || "", done: !!r.done, stayNight: nightIdx });
        out.set(target, list);
      });
    });
    return out;
  }, [bookingRows, entries]);
  const groups = useMemo(() => {
    const out: Record<SegKey, ChinaEntry[]> = { bj1: [], bj2: [], xa: [], gz: [] };
    for (const e of entries) out[e.seg].push(e);
    return out;
  }, [entries]);

  return (
    <div className="max-w-5xl xl:max-w-7xl mx-auto px-4 pb-8">
      <div className="mb-5">
        <h1 className="text-xl font-bold text-gray-900 mb-1">🇨🇳 中国行程</h1>
        <p className="text-sm text-gray-500">
          北京两段 + 西安长住 + 广州全家 4 晚：日期以行程规划为准；吃和玩来自实查证据（本地人常去的老店、夜市与市场档口，不排游客网红店），已订的机票会按日期同步显示在每天卡片里，未出票/未订的明确标注状态。
        </p>
      </div>

      <div
        className="sticky z-20 bg-[#f7f4ee]/95 backdrop-blur-sm -mx-4 px-4 py-2 mb-4 border-b border-gray-200"
        style={{ top: headerH }}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          {(["all", "bj1", "bj2", "xa", "gz"] as const).map((k) => (
            <button
              key={k}
              onClick={() => pickSeg(k)}
              className={`px-2.5 py-1.5 rounded-full text-[13px] font-medium border whitespace-nowrap shrink-0 ${
                activeSeg === k
                  ? "bg-teal-700 text-white border-teal-700"
                  : "bg-white text-gray-600 border-gray-200"
              }`}
            >
              {k === "all" ? "全部" : SEG_TAB_LABEL[k]}
              {defaultSeg === k ? " ★" : ""}
            </button>
          ))}
          <button
            onClick={() => makeDefault(activeSeg)}
            disabled={defaultSeg === activeSeg}
            className="ml-auto px-2.5 py-1.5 rounded-full text-xs font-medium border border-amber-300 bg-amber-50 text-amber-800 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {defaultSeg === activeSeg ? "★ 已是默认" : "☆ 设为默认"}
          </button>
        </div>
      </div>

      {loading && entries.length === 0 ? (
        <p className="text-sm text-gray-500">行程加载中…</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-gray-500">当前规划里暂无北京/西安的天。</p>
      ) : (
        (Object.keys(SEG_META) as SegKey[])
          .filter((k) => activeSeg === "all" || activeSeg === k)
          .map((k) => {
          const items = groups[k];
          // 西安段计划变更后无逐日卡，只剩静态补充卡，仍要渲染
          if (items.length === 0 && k !== "xa") return null;
          return (
            <section key={k} className="mb-8">
              <h2 className="text-lg font-bold text-gray-900 mb-1">{SEG_META[k].title}</h2>
              <p className="text-xs text-gray-500 mb-3">{SEG_META[k].sub}</p>
              {k === "gz" && (
                <div className="bg-white border border-dashed border-amber-300 rounded-xl p-4 mb-3">
                  <div className="flex items-baseline gap-2 flex-wrap mb-1">
                    <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                      待选/待订
                    </span>
                    <span className="font-bold text-gray-900">12月28日 / 1月1日</span>
                    <span className="text-xs text-gray-500">广州</span>
                  </div>
                  <p className="text-sm font-semibold text-gray-800 mb-2">
                    ✈️ 广州四组航班 · 选定/首选摘要（全量 161 班候选在预定筛选里筛）
                  </p>
                  <ul className="space-y-2">
                    {GUANGZHOU_FLIGHT_SUMMARY.map((f) => (
                      <li key={f.legId} className="text-sm">
                        <span className="font-semibold text-gray-800">{f.label}</span>
                        <span className="block text-gray-600">{f.detail}</span>
                        <Link
                          to={`/bookings?menu=flights&leg=${f.legId}`}
                          className="text-teal-700 font-medium underline"
                        >
                          去预定筛选看这组全量候选 →
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-gray-500 mt-2">
                    选定/首选班次已收藏进
                    <Link to="/bookings?menu=track" className="text-teal-700 font-medium underline mx-0.5">价格追踪</Link>
                    盯价；订好后在
                    <Link to="/bookings?menu=final" className="text-teal-700 font-medium underline mx-0.5">最终预定</Link>
                    待订区回填确认号转已确认（与东南亚段同一链路）。
                  </p>
                </div>
              )}
              {k === "gz" && (
                <StaticCard
                  content={GUANGZHOU_HOTEL_OPTIONS}
                  badge="12月28日–1月1日"
                  label="待选"
                  city="广州"
                />
              )}
              {(() => {
                const segDayOptions = items.map((e) => ({
                  day: e.dayNum,
                  iso: e.iso,
                  label: `D${e.dayNum} · ${dateLabel(e.iso)} ${e.cityZh}`,
                }));
                const segScheduledNames = new Set(
                  items.flatMap((e) => {
                    const c =
                      e.seg === "gz"
                        ? GUANGZHOU_DAY_CONTENT[e.iso]
                        : CHINA_DAY_CONTENT[e.iso];
                    return [...(c?.fun ?? []), ...(c?.food ?? []), ...(c?.fixed ?? [])];
                  }),
                );
                const segBookedRestNames = new Set(
                  items.flatMap((e) =>
                    (bookingsByIso.get(e.iso) ?? [])
                      .filter((b) => bookingKind(b) === "restaurant")
                      .map((b) => b.title.trim().toLowerCase()),
                  ),
                );
                const segFavRestNames =
                  favRestNamesByCity.get(items[0]?.cityZh ?? "") ?? new Set<string>();
                return items.map((e) => (
                  <DayCard
                    key={`${e.seg}-${e.iso}`}
                    entry={e}
                    content={
                      e.seg === "gz"
                        ? GUANGZHOU_DAY_CONTENT[e.iso]
                        : CHINA_DAY_CONTENT[e.iso]
                    }
                    bookings={bookingsByIso.get(e.iso) ?? []}
                    dayOptions={segDayOptions}
                    scheduledNames={segScheduledNames}
                    bookedRestNames={segBookedRestNames}
                    favRestNames={segFavRestNames}
                  />
                ));
              })()}
              {k === "bj1" && (
                <StaticCard
                  content={BEIJING_HOME_FOOD}
                  badge="丽水嘉园一带"
                  label="住家补充"
                  city="北京"
                />
              )}
              {k === "bj2" && (
                <StaticCard
                  content={BEIJING_HOME_FOOD}
                  badge="丽水嘉园一带"
                  label="住家补充"
                  city="北京"
                />
              )}
              {k === "bj1" && (
                <StaticCard
                  content={BEIJING_HOSPITAL_FOOD}
                  badge="朝阳医院一带"
                  label="陪诊补充"
                  city="北京"
                />
              )}
              {k === "xa" && (
                <StaticCard content={XIAN_STAY_FOOD} badge="12月11日–28日" label="长住补充" />
              )}
              {k === "xa" && (
                <StaticCard content={XIAN_SUPERSEDED} badge="原计划" label="已作废" />
              )}
            </section>
          );
        })
      )}

      <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-xs text-gray-500 space-y-1">
        <p>
          📝 观察项（不排进行程，有官宣再说）：CLAMP 展「年底北京首站」目前只有传闻级消息（无场馆、无日期）；西安大茂城PARK（纺织城东大茂）2026-09 已挂牌但开业日未公布、位置远郊，12-29／12-30 两个全家窗口明确排除。
        </p>
        <p>
          🍜 西安几条目的价格与营业时间多来自本地实测整理，临行前建议用大众点评现行页面再复核一次；北京展览档期以场馆官方为准。
        </p>
      </div>
    </div>
  );
}
