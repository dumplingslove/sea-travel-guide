/**
 * 预订数据类型：复用 sea_guide_records 表（kind="booking"）。
 * - title = 预订名称（酒店名 / 餐厅名 / 航段…）
 * - body  = BookingData 的 JSON
 * - done  = 是否已确认
 * - day   = 关联的行程天数（可选）
 *
 * 兼容旧格式：body 为三行纯文本（日期/确认号/备注）时按 other 解析。
 */

export type BookingKind = "hotel" | "restaurant" | "attraction" | "transport" | "other";

export type BookingStatus = "option" | "pending" | "booked" | "pending_cancel" | "archived";

/**
 * 作废记录统一判定（2026-12-26 verifier 打回根源修复）：pending_cancel（作废待退改）
 * 与 archived（已失效备选）的原单 done 仍为 true，此前各消费方只看 done，
 * 导致作废的 MU853 / 首尔 JW 万豪进日卡「今日已定」、预定日历与预算已订总额。
 * 铁律：日卡已定 / 日历 / 预算 / 已确认计数一律先过 isVoidBooking 过滤；
 * 作废记录只在待订区以「作废·待退改」样式出现（退改行动项），不冒充已订。
 */
export function isVoidBooking(data: Pick<BookingData, "status"> | BookingStatus | undefined | null): boolean {
  const s = typeof data === "string" ? data : data?.status;
  return s === "pending_cancel" || s === "archived";
}

/** 真已确认 = done 且非作废（作废原单 done=true 不算已确认） */
export function isConfirmedBooking(done: boolean, data: Pick<BookingData, "status">): boolean {
  return !!done && !isVoidBooking(data);
}

export interface BookingData {
  bkind: BookingKind;
  city?: string;
  /** 时间线/清单条目 id：用于"原地转已确认"匹配，改名后依然能对上 */
  sourceId?: string;
  /** YYYY-MM-DD：入住 / 用餐 / 参观 / 出发日期 */
  date?: string;
  /** YYYY-MM-DD：退房日期（仅酒店） */
  dateEnd?: string;
  /** HH:MM：用餐 / 入场 / 出发时间 */
  time?: string;
  /** HH:MM：到达时间（仅交通） */
  timeEnd?: string;
  /** 人数 / 房间数 / 门票张数 */
  guests?: string;
  /** 房型 / 航班号车次 / 订位渠道 / 票种 */
  extra?: string;
  /** 确认号 */
  code?: string;
  note?: string;
  /** 结构化明细（有序标签→值）：出票/订房的关键事实逐项存放（航线/机型/座位/行李/
   * 总价/价格构成/订单号/客票号…），展开区按表格逐行渲染；note 只留真正的补充说明。
   * 2026-10-18 用户：票的信息不要再是一段散文备注，要表格化、有 structure。 */
  details?: Record<string, string>;
  /** 状态机（2026-12-26 双模型 review）：option 待选 / pending 已选定待订 /
   * booked 已订 / pending_cancel 作废待退改 / archived 已失效备选。
   * done 保留作派生（done=true 约等于 booked 或 pending_cancel 的原单）。 */
  status?: BookingStatus;
  /** 互斥备选组 id：组内一条 booked 后其余应转 archived，不删保留比价记录 */
  optionGroup?: string;
  /** 硬死线 ISO（退改/取消/下单截止），驱动预订页告警排序 */
  deadlineAt?: string;
  /** 价格查询日 YYYY-MM-DD，过期提示复核 */
  priceCheckedAt?: string;
}

export const BOOKING_KIND_LABEL: Record<BookingKind, string> = {
  hotel: "酒店",
  restaurant: "餐厅",
  attraction: "景点门票",
  transport: "交通",
  other: "其他",
};

export const BOOKING_KINDS: BookingKind[] = ["hotel", "restaurant", "attraction", "transport", "other"];

/** 每种类型在表单里的字段文案 */
export const BOOKING_FIELD_LABEL: Record<
  BookingKind,
  { date: string; dateEnd?: string; time?: string; timeEnd?: string; guests?: string; extra?: string }
> = {
  hotel: { date: "入住日期", dateEnd: "退房日期", guests: "房间数", extra: "房型" },
  restaurant: { date: "用餐日期", time: "用餐时间", guests: "用餐人数", extra: "订位渠道 / 套餐" },
  attraction: { date: "参观日期", time: "入场时间", guests: "门票张数", extra: "票种" },
  transport: { date: "出发日期", time: "出发时间", timeEnd: "到达时间", guests: "人数", extra: "航班号 / 车次" },
  other: { date: "日期", time: "时间", guests: "数量", extra: "补充信息" },
};

export function parseBookingBody(body: string): BookingData {
  const t = (body || "").trim();
  if (t.startsWith("{")) {
    try {
      const o = JSON.parse(t);
      if (o && typeof o.bkind === "string" && o.bkind in BOOKING_KIND_LABEL) {
        return o as BookingData;
      }
    } catch {
      /* fall through to legacy */
    }
  }
  const pick = (label: string) => {
    const m = t.match(new RegExp(`^${label}：(.*)$`, "m"));
    return m ? m[1].trim() : "";
  };
  const d: BookingData = { bkind: "other" };
  const date = pick("日期");
  const code = pick("确认号");
  const note = pick("备注");
  if (date) d.date = date;
  if (code) d.code = code;
  d.note = note || (t && !date && !code ? t : undefined);
  return d;
}

export function formatBookingBody(d: BookingData): string {
  // dateEnd 是退房日、仅酒店有此字段（见 BookingData 注释）：非酒店一律不落盘。
  // 2026-10-14：详情页预订曾把整段住宿区间（入住→退房）塞进餐厅/景点预设，
  // 弹窗不渲染退房字段却照样存下，列表摘要因此把用餐/参观日显示成日期区间。
  const clean: BookingData = { bkind: d.bkind };
  (["city", "sourceId", "date", "dateEnd", "time", "timeEnd", "guests", "extra", "code", "note", "status", "optionGroup", "deadlineAt", "priceCheckedAt"] as const).forEach((k) => {
    if (k === "dateEnd" && d.bkind !== "hotel") return;
    const v = d[k]?.trim();
    if (v) (clean as unknown as Record<string, string>)[k] = v;
  });
  /* 结构化明细必须在编辑保存时原样保留，否则用户在弹窗里改个日期就会把整张票的明细冲掉 */
  if (d.details && typeof d.details === "object") {
    const det: Record<string, string> = {};
    for (const [k, v] of Object.entries(d.details)) {
      if (typeof v === "string" && v.trim()) det[k] = v.trim();
    }
    if (Object.keys(det).length) clean.details = det;
  }
  return JSON.stringify(clean);
}

/** 列表里的一行摘要 */
export function bookingSummary(d: BookingData): string {
  const parts: string[] = [];
  if (d.city) parts.push(d.city);
  if (d.date) parts.push(d.dateEnd ? `${d.date} → ${d.dateEnd}` : d.date);
  if (d.time) parts.push(d.timeEnd ? `${d.time}–${d.timeEnd}` : d.time);
  if (d.guests) parts.push(d.guests);
  /* 个别记录的 extra 是 {标签: 值} 对象（FHR 酒店单），摘要里展开成值串，不许出现 [object Object] */
  const ex = d.extra as unknown;
  if (ex) parts.push(typeof ex === "string" ? ex : Object.values(ex as Record<string, string>).join(" · "));
  if (d.code) parts.push(`确认号 ${d.code}`);
  /* 价格上卡面（2026-10-18 用户：每张机票/每个酒店的价格要在最终预定里直接看到，
     且用美金显示——外币总价在 details 里带 ≈USD 折算，这里原样带出） */
  if (d.details?.["总价"]) parts.push(`💰 ${d.details["总价"]}`);
  else if (d.details?.["押金"]) parts.push(`💰 押金 ${d.details["押金"]}`);
  if (!parts.length && d.note) parts.push(d.note);
  return parts.join(" · ");
}

export interface BookingPreset {
  id?: number;
  bkind: BookingKind;
  name: string;
  city?: string;
  date?: string;
  dateEnd?: string;
  day?: number | null;
  confirmed?: boolean;
  /** 编辑已有记录时：完整解析后的数据，用于回填表单 */
  data?: BookingData;
}

/**
 * 时间线 / 清单条目 → 预订弹窗预填。
 * （原 bookingChecklist.ts 的旧 20 天清单数据已淘汰，只保留类型与转换函数。）
 */
export interface ChecklistItem {
  id: string;
  bkind: BookingKind;
  name: string;
  city: string;
  date?: string;
  dateEnd?: string;
  time?: string;
  timeEnd?: string;
  day?: number | null;
  guests?: string;
  extra?: string;
  note?: string;
}

export function presetFromChecklist(item: ChecklistItem): BookingPreset {
  // dateEnd 是退房日、仅酒店有此字段（见 BookingData 注释）：与 formatBookingBody
  // 同契约，非酒店一律不带——2026-10-14 预填审计：清单条目此前全不传 dateEnd，
  // 酒店条目因此只有入住日、退房要手填；现酒店条目已传 checkOut，这里按类型把关，
  // 防止将来某个非酒店条目误带 dateEnd 又重演「用餐日显示成日期区间」。
  const dateEnd = item.bkind === "hotel" ? item.dateEnd : undefined;
  const data: BookingData = {
    bkind: item.bkind,
    city: item.city,
    sourceId: item.id,
    date: item.date,
    dateEnd,
    time: item.time,
    timeEnd: item.timeEnd,
    guests: item.guests,
    extra: item.extra,
    note: item.note,
  };
  return {
    bkind: item.bkind,
    name: item.name,
    city: item.city,
    date: item.date,
    dateEnd,
    day: item.day ?? null,
    data,
  };
}
