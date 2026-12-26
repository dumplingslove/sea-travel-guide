/**
 * /bookings 预订行动时间线：按"最晚行动时间"分组，不是按类目堆砌。
 * 行动（本组件）/ 参考（BookingStatusSummary 城市明细）/ 记录（用户预订记录）三层分工。
 */
import { useMemo, useState } from "react";
import { hotels, restaurants } from "@/guide/data";
import { getLiveHotelPrice, liveDisplayRate, livePriceDatasetStatus } from "@/guide/hotelLivePrices";
import { usePlanScope, useFullTripSegments } from "@/guide/GuideApp";
import {
  getRestaurantBookingPolicy,
  bookingPolicyBadge,
} from "./restaurantBookingStatus";
import { placeDetailPath } from "@/guide/placeDetail";
import { DetailLink, useDetailReturn } from "@/components/DetailReturn";
import type { ChecklistItem } from "./bookingTypes";
import {
  FLIGHT_LEGS,
  isVoidFlightLeg,
  FALLBACK_STAYS,
  ADVANCE_TICKETS,
  GROUP_META,
  flightDateFromPlan,
  hotelStaysFromPlan,
  refreshLegFromDb,
  carrierBaggageLabel,
  carrierCheckedLabel,
  CARRIER_BAGGAGE_NOTE,
  type BookByGroup,
  type FlightLegInfo,
  type HotelStay,
  type PlanSegment,
} from "./bookingTimeline";

const KIND_BADGE: Record<string, string> = {
  flight: "bg-indigo-600 text-white",
  hotel: "bg-teal-700 text-white",
  restaurant: "bg-amber-600 text-white",
  attraction: "bg-sky-600 text-white",
};
const KIND_LABEL: Record<string, string> = {
  flight: "机票",
  hotel: "酒店",
  restaurant: "餐厅",
  attraction: "景点",
};

function AddButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-full border border-teal-600 text-teal-700 hover:bg-teal-700 hover:text-white transition-colors"
    >
      ＋ 加入预订
    </button>
  );
}

/** 时间线条目已加入记录后的原地状态 */
export interface TimelineMatch {
  confirmed: boolean;
  summary?: string;
  onView: () => void;
}

function Row({
  kind,
  name,
  meta,
  headline,
  sub,
  to,
  detailCardId,
  onAdd,
  added,
  expandLabel,
  expandContent,
}: {
  kind: string;
  name: string;
  meta: string;
  headline: React.ReactNode;
  sub?: string;
  to?: string;
  /** 详情返回定位用 cardId（to 存在时有效） */
  detailCardId?: string;
  onAdd?: () => void;
  added?: TimelineMatch;
  /** 展开按钮文案，如"看 13 个直飞选项"；不传则无展开区 */
  expandLabel?: string;
  /** 展开后在原地显示的候选对比 / 点选内容 */
  expandContent?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="py-2.5 border-b border-gray-100 last:border-0">
      <div className="flex items-center gap-3">
      <span
        className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full ${KIND_BADGE[kind]}`}
      >
        {KIND_LABEL[kind]}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {to ? (
            <DetailLink
              to={to}
              pageKey="booking-timeline"
              cardId={detailCardId || `timeline-${kind}-${name}`}
              className="font-medium text-gray-900 hover:text-teal-700 hover:underline truncate"
            >
              {name}
            </DetailLink>
          ) : (
            <span className="font-medium text-gray-900 truncate">{name}</span>
          )}
          <span className="text-xs text-gray-400 shrink-0">{meta}</span>
        </div>
        <div className="mt-0.5 text-sm text-gray-600">{headline}</div>
        {added?.summary && (
          <div className="mt-0.5 text-xs text-teal-700 font-medium truncate">
            {added.confirmed ? "✓ " : "· "}
            {added.summary}
          </div>
        )}
        {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
      </div>
      {added ? (
        <div className="shrink-0 flex flex-col items-end gap-1">
          <span
            className={`text-xs font-medium px-2.5 py-1 rounded-full border ${
              added.confirmed
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-amber-50 text-amber-700 border-amber-200"
            }`}
          >
            {added.confirmed ? "✓ 已确认" : "待确认"}
          </span>
          <button
            onClick={added.onView}
            className="text-xs text-teal-700 underline underline-offset-2"
          >
            查看 / 修改
          </button>
        </div>
      ) : (
        onAdd && <AddButton onClick={onAdd} />
      )}
      </div>
      {expandContent && (
        <div className="mt-1.5 ml-0 sm:ml-[68px]">
          <button
            onClick={() => setOpen(!open)}
            className="text-xs font-medium text-teal-700 hover:underline"
          >
            {open ? "收起 ▲" : `${expandLabel ?? "看候选"} ▼`}
          </button>
          {open && (
            <div className="mt-2 rounded-lg bg-gray-50 border border-gray-200 p-2.5">
              {expandContent}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Group({
  id,
  count,
  children,
  defaultOpen = true,
}: {
  id: BookByGroup;
  count: number;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const g = GROUP_META[id];
  return (
    <section className="bg-white rounded-xl border border-gray-200 mb-4 overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50"
      >
        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${g.dot}`} />
        <span className="font-bold text-gray-900">{g.title}</span>
        <span className="text-xs text-gray-400 truncate flex-1">{g.hint}</span>
        <span className="text-xs font-medium text-gray-500 bg-gray-100 rounded-full px-2 py-0.5 shrink-0">
          {count}
        </span>
        <span className="text-gray-400 text-xs shrink-0">
          {open ? "▲" : "▼"}
        </span>
      </button>
      {open && <div className="px-4 pb-3 pt-1 border-t border-gray-100">{children}</div>}
    </section>
  );
}

function fmtChecked(iso: string): string {
  const m = iso.match(/(\d+)-(\d+)-(\d+)/);
  return m ? `${Number(m[2])}-${Number(m[3])}` : iso;
}

/** 候选点选按钮：未选 → 点选按钮；已加入 → 原地状态（与 Row 右侧一致） */
function PickState({
  action,
  pickLabel,
}: {
  action: { onAdd?: () => void; added?: TimelineMatch };
  pickLabel: string;
}) {
  if (action.added) {
    const a = action.added;
    return (
      <div className="shrink-0 flex flex-col items-end gap-1">
        <span
          className={`text-xs font-medium px-2.5 py-1 rounded-full border ${
            a.confirmed
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-amber-50 text-amber-700 border-amber-200"
          }`}
        >
          {a.confirmed ? "✓ 已确认" : "待确认"}
        </span>
        <button
          onClick={a.onView}
          className="text-xs text-teal-700 underline underline-offset-2"
        >
          查看 / 修改
        </button>
      </div>
    );
  }
  return action.onAdd ? (
    <button
      onClick={action.onAdd}
      className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-full bg-teal-700 text-white hover:bg-teal-800 transition-colors"
    >
      {pickLabel}
    </button>
  ) : null;
}

/** ISO 日期 → "12/6" 短标签 */
function shortMd(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${m}/${d}`;
}

/** 住宿段的 D 天数标签，如 "D1–D5"（行程首日为 D1） */
function stayDaysLabel(s: HotelStay, firstStart?: string): string {
  if (!firstStart) return "";
  const n = (iso: string) =>
    Math.round((new Date(iso).getTime() - new Date(firstStart).getTime()) / 86400000) + 1;
  return `D${n(s.checkIn)}–D${n(s.checkOut)}`;
}

/** 城市停留日期标签，如"新加坡 · 12/6–12/10 · D1–D5"（按行程规划推导的住宿段） */
function cityStayLabel(city: string, stays: HotelStay[], firstStart?: string): string {
  const s = stays.find((x) => x.city === city);
  if (!s) return city;
  const days = stayDaysLabel(s, firstStart);
  return `${city} · ${shortMd(s.checkIn)}–${shortMd(s.checkOut)}${days ? ` · ${days}` : ""}`;
}

export default function BookingTimeline({
  onAdd,
  matchRecord,
}: {
  onAdd: (item: ChecklistItem) => void;
  /** 时间线条目 → 已加入的记录（原地转已确认用）；没有返回 undefined */
  matchRecord: (item: ChecklistItem) => TimelineMatch | undefined;
}) {
  useDetailReturn("booking-timeline");
  const mk = (
    id: string,
    bkind: ChecklistItem["bkind"],
    name: string,
    city: string,
    extra: Partial<ChecklistItem> = {},
  ): ChecklistItem => ({ id, bkind, name, city, ...extra });

  /** 条目动作：已加入 → 原地状态；未加入 → ＋ 加入预订 */
  const actionFor = (item: ChecklistItem): { onAdd?: () => void; added?: TimelineMatch } => {
    const added = matchRecord(item);
    if (added) return { added };
    return { onAdd: () => onAdd(item) };
  };

  /* 2026-10-03 用户：改了大行程后航班/酒店日期要跟着变。
   * 预订页此前直接渲染 FLIGHT_LEGS / HOTEL_STAYS 的写死日期（航班 12-11 等、酒店入住 12-06/12-11/12-14/12-16），
   * 与行程规划错位。这里按云端行程规划推导，与攻略页航班 tab 同口径。 */
  const { segments } = usePlanScope();
  const segs: PlanSegment[] = segments.map((s) => ({
    city: s.city,
    start: s.start,
    end: s.end,
    days: s.days,
  }));
  const firstStart = segs[0]?.start ?? FALLBACK_STAYS[0]!.checkIn;
  /* 航班日期须走完整大行程链（2026-10-14 site-improve，与 GuideApp 航班页 /
   * FavoriteActionList 同口径）：schedule 段表没有分开行动的西安/北京段，
   * 曼谷→西安、曼谷→北京用 segs 算 flightDateFromPlan 恒返回 null、只能停在
   * 静态日期上（行程改了不跟随）；day 重算的锚点也要用完整链首日（北京段首日，
   * 与 FLIGHT_LEGS 静态 day 的 D1 口径一致），用 schedule 首日（新加坡）会差 8 天。
   * 酒店住宿段仍用 segs：城市范围口径不变（北京/西安住家里不进酒店组）。 */
  const fullSegments = useFullTripSegments();
  const flightSegs: PlanSegment[] = fullSegments.map((s) => ({
    city: s.city,
    start: s.start,
    end: s.end,
    days: s.days,
    segId: s.segId,
  }));
  const tripFirstStart = flightSegs[0]?.start ?? firstStart;
  const legs: FlightLegInfo[] = useMemo(
    () =>
      FLIGHT_LEGS.map((f) => {
        if (!f.stale && !isVoidFlightLeg(f) && flightSegs.length > 0) {
          const planDate = flightDateFromPlan(f.route, flightSegs);
          if (planDate && planDate !== f.date) {
            // 深拷贝一条再按正确日期重查库，不污染静态 FLIGHT_LEGS
            const leg: FlightLegInfo = JSON.parse(JSON.stringify(f));
            refreshLegFromDb(leg, planDate);
            if (tripFirstStart) {
              const d =
                Math.round(
                  (new Date(leg.date).getTime() - new Date(tripFirstStart).getTime()) / 86400000,
                ) + 1;
              if (d >= 1) leg.day = d;
            }
            return leg;
          }
        }
        return f;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [segments, fullSegments],
  );
  const stays: HotelStay[] = useMemo(
    () => (segs.length > 0 ? hotelStaysFromPlan(segs) : FALLBACK_STAYS),
    [segments],
  );
  const stayLabel = (city: string) => cityStayLabel(city, stays, firstStart);

  // ---- 酒店：每城最低参考价 ----
  const cityMinPrice = (city: string): string | null => {
    const list = hotels.filter((h) => h.city === city);
    let min: number | null = null;
    let when = "";
    list.forEach((h) => {
      const p = getLiveHotelPrice(h.name);
      const rate = liveDisplayRate(p);
      if (rate) {
        if (min == null || rate.perNightUSD < min) {
          min = rate.perNightUSD;
          when = p!.checkedAt;
        }
      }
    });
    return min != null ? `$${min}/晚起 · 查于${fmtChecked(when)}` : null;
  };

  // ---- 餐厅：按政策分组（仅四城） ----
  const four = ["新加坡", "普吉", "曼谷", "清迈"];
  const rests = restaurants.filter((r) => four.includes(r.city));
  const mustBook = rests.filter(
    (r) => getRestaurantBookingPolicy(r.name)?.policy === "must_book",
  );
  const peakRec = rests.filter(
    (r) => getRestaurantBookingPolicy(r.name)?.policy === "peak_recommended",
  );
  const localCount = rests.filter((r) => {
    const p = getRestaurantBookingPolicy(r.name)?.policy;
    return p === "walkup_or_queue" || p === "free_no_booking";
  }).length;

  /** 餐厅行：行内"加入预订"与展开区"就选这家"共用同一预订项，选定即进预订记录 */
  const restRow = (r: (typeof rests)[number]) => {
    const badge = bookingPolicyBadge(r.name);
    const item = mk(`tl-rest-${r.name}`, "restaurant", r.name, r.city, {
      note: `预订政策：${badge.text}`,
    });
    const act = actionFor(item);
    return (
      <Row
        key={r.name}
        kind="restaurant"
        name={r.name}
        meta={r.city}
        headline={
          <span
            title={badge.title}
            className={`text-xs font-medium px-2 py-0.5 rounded-full border ${badge.cls}`}
          >
            {badge.text}
          </span>
        }
        sub={getRestaurantBookingPolicy(r.name)?.reason}
        to={placeDetailPath("restaurant", r.city, r.name)}
        detailCardId={`timeline-restaurant-${r.city}-${r.name}`}
        expandLabel="看详情选这家"
        expandContent={
          <div className="text-xs text-gray-600 space-y-1.5">
            <div className="text-gray-500">{r.meta}</div>
            {r.detail && (
              <div>
                {r.detail.length > 160 ? r.detail.slice(0, 160) + "…" : r.detail}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 pt-1">
              <DetailLink
                to={placeDetailPath("restaurant", r.city, r.name)}
                pageKey="booking-timeline"
                cardId={`timeline-restaurant-${r.city}-${r.name}`}
                className="text-teal-700 underline underline-offset-2"
              >
                完整详情页
              </DetailLink>
              <PickState action={act} pickLabel="就选这家" />
            </div>
          </div>
        }
        onAdd={act.onAdd}
        added={act.added}
      />
    );
  };

  /** 餐厅按城市+停留日期分组展示 */
  const restGroups = (list: typeof rests) =>
    four.map((city) => {
      const items = list.filter((r) => r.city === city);
      if (items.length === 0) return null;
      return (
        <div key={city}>
          <div className="mt-3 mb-1 text-xs font-bold text-gray-700 bg-gray-100 rounded px-2 py-1">
            {stayLabel(city)}
          </div>
          {items.map(restRow)}
        </div>
      );
    });

  return (
    <div className="mb-8">
      {/* 现在就锁：机票 */}
      <Group id="now" count={legs.length}>
        {legs.map((f) => {
          const isIntl = f.kind === "intl";
          const directCount = (f.options ?? []).filter((o) => (o.stops ?? 0) === 0).length;
          const nonstopBadge = f.flightState === "ok" ? (
            <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-600 text-white align-middle">
              ✈️ 直飞
            </span>
          ) : null;
          const staleBadge = f.stale ? (
            <span
              title="本候选为旧方案，价格不再刷新，仅供参考；现行回程（2026-10-13 定）：分开行动最后一天高铁北京→西安汇合，全家一起西安→首尔（住 2 晚）→西雅图"
              className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-600 text-white align-middle"
            >
              ⚠️ 旧方案 · 已停更
            </span>
          ) : null;
          const voidBadge = isVoidFlightLeg(f) ? (
            <span
              title={f.note || "作废待退改"}
              className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-red-600 text-white align-middle"
            >
              ⚠️ 作废·待退改
            </span>
          ) : null;
          const ticketedBadge = f.ticketed && !isVoidFlightLeg(f) ? (
            <span
              title={f.note || "已出票，以出票邮件为准"}
              className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-600 text-white align-middle"
            >
              ✅ 已出票
            </span>
          ) : null;
          const headline = (
            <>
              {staleBadge}
              {voidBadge}
              {ticketedBadge}
              {f.flightState === "none" ? (
            <span className="text-gray-500">
              暂无直飞{f.queriedAt ? `（${f.queriedAt}实查）` : ""}
            </span>
          ) : f.flightState === "pending" ? (
            <span className="text-gray-500">
              ⏳ 航班待查询（航班库暂无该日期实查数据，不能据此推断无直飞）
            </span>
          ) : isIntl && !(f.options ?? []).some((o) => o.pickLabel) ? (
            <span>
              <span className="text-amber-700">待定：尚未比价选定</span>
              {nonstopBadge}
            </span>
          ) : f.priceNote ? (
            <span>
              {nonstopBadge}
              <b className="text-teal-700">{f.priceNote}</b>
              {f.businessPriceNote && (
                <span className="text-gray-500"> · 商务舱 {f.businessPriceNote}</span>
              )}
              {f.carrier && <span className="text-gray-500"> · {f.carrier}</span>}
              {f.schedule && <span className="text-gray-500"> · {f.schedule}</span>}
              {f.fragile && (
                <span className="text-rose-600 font-medium"> · 当天仅1班，先锁这段</span>
              )}
            </span>
          ) : (
            <span className="text-gray-400">价格核验中…</span>
          )}
            </>
          );
          return (
            <Row
              key={f.id}
              kind="flight"
              name={f.route}
              meta={f.stale ? `${f.dateLabel} · 旧方案候选` : `${f.dateLabel} · D${f.day}转场`}
              headline={headline}
              sub={
                f.stale
                  ? `${f.note}（旧方案已停更：现行回程为高铁北京→西安汇合、全家一起西安→首尔住 2 晚，本候选价格不再刷新，仅供参考）`
                  : f.note
              }
              expandLabel={
                f.options && f.options.length > 0
                  ? directCount === f.options.length
                    ? `看 ${f.options.length} 个直飞选项`
                    : `看 ${f.options.length} 个选项（${directCount}个直飞）`
                  : undefined
              }
              expandContent={
                f.options && f.options.length > 0 ? (
                  <div className="space-y-1.5">
                    {f.options.map((o) => {
                      const act = actionFor(
                        mk(
                          `tl-flight-${f.id}-${o.flight}`,
                          "transport",
                          `机票 ${f.route} ${o.carrier}${o.flight}`,
                          "",
                          {
                            date: f.date || undefined,
                            day: f.day,
                            note: `${o.depart}→${o.arrive}${
                              o.arrivePlusDay ? "+1" : ""
                            } · ${f.currency === "CNY" ? "¥" : "$"}${o.price?.toLocaleString("en-US")}${
                              f.priceBasis ? `（${f.priceBasis}）` : ""
                            } · ${carrierCheckedLabel(o.flight || o.carrierCode || "")}`,
                          },
                        ),
                      );
                      return (
                        <div
                          key={`${o.flight}-${o.depart}`}
                          className={`rounded-lg border px-2.5 py-2 flex items-center gap-2 ${
                            o.recommend
                              ? "border-teal-500 bg-teal-50/60"
                              : "border-gray-200 bg-white"
                          }`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-gray-900">
                              {o.recommend && (
                                <span className="mr-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-teal-600 text-white align-middle">
                                  {o.pickLabel ?? "推荐"}
                                </span>
                              )}
                              {o.carrier} {o.flight}
                              <span className="ml-1.5 text-xs font-normal text-amber-800">{carrierBaggageLabel(o.flight || o.carrierCode || "")}</span>
                            </div>
                            <div className="text-xs text-gray-500 mt-0.5">
                              {o.depart} → {o.arrive}
                              {o.arrivePlusDay ? "+1" : ""} ·{" "}
                              {(o.stops ?? 0) === 0 ? (
                                <span className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-600 text-white align-middle">
                                  ✈️ 直飞
                                </span>
                              ) : (
                                `${o.stops}停${o.via ? `经${o.via}` : ""}`
                              )}{" "}
                              ·{" "}
                              <b className="text-teal-700">{f.currency === "CNY" ? "¥" : "$"}{o.price?.toLocaleString("en-US")}</b>
                              {f.priceBasis ? `（${f.priceBasis}）` : ""}
                              · {carrierCheckedLabel(o.flight || o.carrierCode || "")} ·{" "}
                              {o.refundable === "yes"
                                ? "可退"
                                : o.refundable === "no"
                                ? "不可退"
                                : "退改待查"}
                              {o.changeable === "yes" ? "/可改" : ""}
                            </div>
                            {o.recommend && o.recommendReason && (
                              <div className="text-xs text-teal-700 mt-0.5">
                                {o.recommendReason}
                              </div>
                            )}
                          </div>
                          <PickState action={act} pickLabel="选这班" />
                        </div>
                      );
                    })}
                    <div className="text-[11px] text-gray-400 pt-0.5">
                      Google Flights 实查{f.queriedAt ? ` ${f.queriedAt}` : ""}
                      {f.stale
                        ? "；本候选为旧方案已停更，价格不再刷新，仅供参考"
                        : "；价格动态，出票前重查退改"}
                      {`；${CARRIER_BAGGAGE_NOTE}`}
                    </div>
                    {f.businessOptions && f.businessOptions.length > 0 && (
                      <div className="pt-2">
                        <div className="text-xs font-medium text-gray-700 mb-1.5">商务舱直飞</div>
                        {f.businessOptions.map((o) => (
                          <div
                            key={`biz-${o.flight}-${o.depart}`}
                            className="rounded-lg border px-2.5 py-2 flex items-center gap-2 border-purple-200 bg-purple-50/40 mb-1.5"
                          >
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium text-gray-900">
                                <span className="mr-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-purple-600 text-white align-middle">
                                  商务
                                </span>
                                {o.carrier} {o.flight}
                                <span className="ml-1.5 text-xs font-normal text-amber-800">{carrierBaggageLabel(o.flight)}</span>
                              </div>
                              <div className="text-xs text-gray-500 mt-0.5">
                                {o.depart} → {o.arrive}
                                {o.arrivePlusDay ? "+1" : ""} ·{" "}
                                <b className="text-purple-700">${o.price}</b>
                                {f.priceBasis ? `（${f.priceBasis}）` : ""}
                              </div>
                              {o.recommendReason && (
                                <div className="text-xs text-purple-700 mt-0.5">
                                  {o.recommendReason}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : undefined
              }
              {...actionFor(
                mk(`tl-${f.id}`, "transport", `机票 ${f.route}`, "", {
                  date: f.date || undefined,
                  day: f.day,
                  note: f.note,
                }),
              )}
            />
          );
        })}
        <p className="text-xs text-gray-400 mt-2">
          8 段价格为 Google Flights 2026-09-27 实查价（动态，会变）；泰国顺序为普吉→清迈→曼谷→西安；出票前重查退改政策。
        </p>
      </Group>

      {/* 提前60天：酒店 */}
      <Group id="d60" count={stays.length}>
        {stays.map((s) => {
          const checkInLabel = s.checkIn.slice(5);
          const bookedBadge = s.booked ? (
            <span
              title={s.confirmationCode ? `确认号 ${s.confirmationCode}` : "已预订"}
              className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-600 text-white align-middle"
            >
              ✅ 已预订{s.bookedHotelName ? ` · ${s.bookedHotelName}` : ""}
            </span>
          ) : null;
          const cands = hotels
            .filter((h) => h.city === s.city)
            .map((h) => ({ h, p: getLiveHotelPrice(h.name) }))
            .sort((a, b) => {
              const ra = liveDisplayRate(a.p);
              const rb = liveDisplayRate(b.p);
              const pa = ra ? ra.perNightUSD : Infinity;
              const pb = rb ? rb.perNightUSD : Infinity;
              return pa - pb;
            });
          const min = cityMinPrice(s.city);
          return (
            <Row
              key={s.city}
              kind="hotel"
              name={`${s.city} · ${s.booked ? "已定" : "选 1 家"}`}
              meta={`${checkInLabel}入住 ${s.nights}晚 · ${stayDaysLabel(s, firstStart)}${s.confirmationCode ? ` · 确认号 ${s.confirmationCode}` : ""}`}
              headline={
                min ? (
                  <span>
                    {bookedBadge}
                    {cands.length} 家候选 · <b className="text-teal-700">{min}</b>
                  </span>
                ) : (
                  <span className="text-gray-400">{bookedBadge}{cands.length} 家候选 · {livePriceDatasetStatus() === "error" ? "价格加载失败，刷新页面会重新加载" : livePriceDatasetStatus() !== "ready" ? "价格加载中…" : "暂无实时价"}</span>
                )
              }
              sub="点「看候选」直接对比选定；价格按行程日期查询，仅供参考"
              to="#city-ref"
              expandLabel={`看 ${cands.length} 家候选`}
              expandContent={
                <div>
                  {cands.map(({ h, p }) => {
                    const act = actionFor(
                      mk(`tl-hotel-pick-${s.city}-${h.name}`, "hotel", h.name, s.city, {
                        date: s.checkIn,
                        dateEnd: s.checkOut,
                        note: `${checkInLabel}入住 ${s.nights}晚${
                          (() => { const r = liveDisplayRate(p); return r ? ` · $${r.perNightUSD}/晚${p && !p.base ? "（套房）" : ""}` : ""; })()
                        }`,
                      }),
                    );
                    return (
                      <div
                        key={h.name}
                        className="flex items-start gap-2 py-2 border-b border-gray-100 last:border-0"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-medium text-gray-900">
                              {h.name}
                            </span>
                            {h.hotelGroup === "Marriott" && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-neutral-900 text-amber-300">
                                Marriott
                              </span>
                            )}
                            {h.hotelGroup === "Hyatt" && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-800 text-white">
                                Hyatt
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-500 truncate">{h.meta}</div>
                          {(() => { const rate = liveDisplayRate(p); return rate ? (
                            <div className="text-xs mt-0.5">
                              <b className="text-teal-700">
                                ${rate.perNightUSD}/晚{p && !p.base ? "（套房）" : ""}
                              </b>
                              <span className="text-gray-400">
                                {" "}
                                · 查于{fmtChecked(p!.checkedAt)}
                              </span>
                            </div>
                          ) : !p && livePriceDatasetStatus() === "error" ? (
                            <div className="text-xs text-red-500 mt-0.5">价格加载失败，刷新页面会重新加载</div>
                          ) : !p && livePriceDatasetStatus() !== "ready" ? (
                            <div className="text-xs text-gray-400 mt-0.5">价格加载中…</div>
                          ) : (
                            <div className="text-xs text-gray-400 mt-0.5">暂无实时价</div>
                          ); })()}
                          {h.best && (
                            <div className="text-xs text-gray-400 mt-0.5">
                              {h.best.length > 90 ? h.best.slice(0, 90) + "…" : h.best}
                            </div>
                          )}
                        </div>
                        <div className="shrink-0 flex flex-col items-end gap-1">
                          <PickState action={act} pickLabel="选这家" />
                          <DetailLink
                            to={placeDetailPath("hotel", h.city, h.name)}
                            pageKey="booking-timeline"
                            cardId={`timeline-hotel-${h.city}-${h.name}`}
                            className="text-xs text-teal-700 underline underline-offset-2"
                          >
                            详情
                          </DetailLink>
                        </div>
                      </div>
                    );
                  })}
                </div>
              }
              {...actionFor(
                mk(`tl-hotel-${s.city}`, "hotel", `${s.city}酒店（待选定）`, s.city, {
                  date: s.checkIn,
                  dateEnd: s.checkOut,
                  note: `${s.nights}晚 · ${cands.length}家候选`,
                }),
              )}
            />
          );
        })}
      </Group>

      {/* 提前30天：必须订位的餐厅（按城市+停留日期分组） */}
      <Group id="d30" count={mustBook.length}>
        {restGroups(mustBook)}
      </Group>

      {/* 提前14天：建议订位 + 提前购票 */}
      <Group id="d14" count={peakRec.length + ADVANCE_TICKETS.length}>
        {restGroups(peakRec)}
        {four.map((city) => {
          const items = ADVANCE_TICKETS.filter((a) => a.city === city);
          if (items.length === 0) return null;
          return (
            <div key={`attr-${city}`}>
              <div className="mt-3 mb-1 text-xs font-bold text-gray-700 bg-gray-100 rounded px-2 py-1">
                {stayLabel(city)}
              </div>
              {items.map((a) => {
                const item = mk(`tl-attr-${a.name}`, "attraction", a.name, a.city, {
                  day: a.day ?? null,
                  note: a.reason,
                });
                const act = actionFor(item);
                return (
                  <Row
                    key={a.name}
                    kind="attraction"
                    name={a.name}
                    meta={a.city}
                    headline={
                      a.level === "must" ? (
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full border bg-rose-50 text-rose-700 border-rose-200">
                          必须提前订票
                        </span>
                      ) : (
                        <span className="text-sky-700 font-medium">建议提前购票</span>
                      )
                    }
                    sub={a.reason}
                    to={placeDetailPath("attraction", a.city, a.name)}
                    detailCardId={`timeline-attraction-${a.city}-${a.name}`}
                    expandLabel="查看选这个"
                    expandContent={
                      <div className="text-xs text-gray-600 space-y-1.5">
                        <div>
                          <span className="font-medium text-gray-700">
                            为什么提前订：
                          </span>
                          {a.reason}
                        </div>
                        {a.channel && (
                          <div>
                            <span className="font-medium text-gray-700">
                              购票渠道：
                            </span>
                            {a.channel}
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div className="flex items-center gap-3">
                            {a.ticketUrl && (
                              <a
                                href={a.ticketUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="font-medium text-teal-700 underline underline-offset-2"
                              >
                                官方购票 ↗
                              </a>
                            )}
                            <DetailLink
                              to={placeDetailPath("attraction", a.city, a.name)}
                              pageKey="booking-timeline"
                              cardId={`timeline-attraction-${a.city}-${a.name}`}
                              className="text-teal-700 underline underline-offset-2"
                            >
                              完整详情页
                            </DetailLink>
                          </div>
                          <PickState action={act} pickLabel="就选这个" />
                        </div>
                      </div>
                    }
                    onAdd={act.onAdd}
                    added={act.added}
                  />
                );
              })}
            </div>
          );
        })}
        {ADVANCE_TICKETS.length === 0 && (
          <p className="text-xs text-gray-400 mt-1">
            景点提前购票清单核验中，有研究结论的会列在这里。
          </p>
        )}
      </Group>

      {/* 当地解决 */}
      <Group id="local" count={localCount} defaultOpen={false}>
        <p className="text-sm text-gray-600 py-2">
          四城共 <b>{localCount}</b> 家餐厅无需提前操作（现场排队或直接前往），
          完整名单在下方城市参考区。
        </p>
      </Group>
    </div>
  );
}
