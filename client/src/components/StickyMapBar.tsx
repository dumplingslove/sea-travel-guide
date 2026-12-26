import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LL, addAmapTiles } from "@/lib/amap";
import { airportForCity, type AirportInfo } from "@/data/airportCoords";
import { CITY_COORDS, CITY_ID_BY_ZH } from "@/data/cityCoords";
import { placesForCity } from "@/data/placeCoords";
import { findStopCoord, STOP_COORDS } from "@/data/stopCoords";
import { days, attractions } from "@/guide/data";

/**
 * 景点名模糊匹配坐标（2026-10-06）。
 * 背景：data.ts 景点名（如"郑王庙 Wat Arun"）与行程站点名（如"郑王庙"）命名口径不一致，
 * 精确匹配在 8 城漏掉 58 个景点。归一化（去括号/空格/中英文标点）后双向包含即命中，
 * 口径与本文件酒店/餐厅的 includes 匹配一致；要求较短一方 ≥2 字，避免"塔"这类单字误撞。
 * 置信度低于精确匹配与人工核验坐标，故放在兜底链最后。
 */
function findAttractionCoordFuzzy(name: string) {
  const norm = (s: string) =>
    s.toLocaleLowerCase().replace(/[（(].*?[）)]/g, "").replace(/[\s·・—–\-,，.。&＆]/g, "");
  const want = norm(name);
  if (want.length < 2) return undefined;
  for (const dayNum of Object.keys(STOP_COORDS)) {
    const hit = STOP_COORDS[Number(dayNum)].find((s) => {
      const cand = norm(s.name);
      if (cand.length < 2) return false;
      return cand.includes(want) || want.includes(cand);
    });
    if (hit) return hit;
  }
  return undefined;
}

/** 地图错误边界（2026-10-04 用户：收起→展开白屏修三次未好；改打法：
 * 地图再怎么崩也只显示重试按钮，绝不把整页拖白） */
class MapErrorBoundary extends Component<{ children: ReactNode; title: string }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { console.error("[StickyMap]", this.props.title, err); }
  render() {
    if (this.state.err) {
      return (
        <div className="sticky z-[6] -mx-4 px-4 bg-[#faf8f3]/95 border-b border-gray-200 py-3 text-sm text-gray-600">
          <span>{this.props.title} 加载出错</span>
          <button
            className="ml-3 text-teal-700 underline"
            onClick={() => this.setState({ err: null })}
          >重试</button>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * 吸顶地图条（2026-10-03 用户需求；2026-10-03 晚用户改口：行程页要常显地图）：
 * - sticky 在屏幕最上方（header 之下）；alwaysVisible 时常显地图、无需点展开，
 *   否则点 ▾/▴ 展开折叠，折叠时只占一条细 bar
 * - activeCity 变化时：该城市的点高亮（放大+红圈脉冲），其他城市点淡化；
 *   地图平滑飞到该城市
 * - 2026-10-04 用户：点选景点只平移（panTo，保持当前 zoom），不要放大效果；
 *   被选中的景点平移到视野中央
 * - 2026-10-04 用户：景点名称标签默认不显示，标题栏加"名称"开关控制
 *   （替代旧的 zoom>=14 自动显示口径）
 * - 自动标注所涉城市的机场（✈️ 紫色图标）
 */

export type StickyMapKind = "hotel" | "restaurant" | "attraction" | "itinerary" | "airport";

export interface StickyMapItem {
  name: string;
  city: string;
  lat: number;
  lng: number;
  kind: StickyMapKind;
  note?: string;
  /** 候选（非已收藏）：2026-10-04 用户要在预订页地图看到全部候选酒店/餐厅；
   * 候选用小一号灰色 marker，点击只弹信息框，不关联卡片 */
  candidate?: boolean;
}

/** 地图 marker 的稳定 key：`${kind}:${city}:${name}`（预订卡片用它与地图点关联） */
export function stickyItemKey(kind: string, city: string, name: string): string {
  return `${kind}:${city}:${name}`;
}

/** 航班航线：出发/到达两个机场 + 连线（行动安排页航班卡片用） */
export interface FlightRoute {
  /** 与卡片关联的唯一 key（建议用 stickyItemKey("flight", city, title)） */
  key: string;
  /** 显示名，如 "新加坡 → 普吉" */
  name: string;
  /** 出发城市中文名（airportForCity 可查到机场） */
  fromCity: string;
  /** 到达城市中文名 */
  toCity: string;
}

/** 当日路线站点（行程页点选模式：点某天卡片后顶栏地图只显示这一天） */
export interface DayRouteStop {
  name: string;
  lat: number;
  lng: number;
  kind: "attraction" | "restaurant" | "hotel" | "airport";
}
/** 当日路线：stops 按游览顺序排列，景点连线 */
export interface DayRoute {
  day: number;
  city: string;
  label: string;
  stops: DayRouteStop[];
}

const KIND_EMOJI: Record<StickyMapKind, string> = {
  hotel: "🏨",
  restaurant: "🍽️",
  attraction: "🏛️",
  itinerary: "📍",
  airport: "✈️",
};

/**
 * 规范经度（2026-10-04 点选模式重构：所有航线统一挪到以太平洋为中心的世界副本，
 *  每个机场全站只保留一个标记，从根子上杜绝"同一机场在 DOM 里出现两次"）。
 * 把经度平移到离 center 最近的 ±360° 副本（如西雅图 -122.3 → 237.7），
 * 连线自动走最短路径（太平洋），不再逐段 wrap。
 */
const WORLD_CENTER_LNG = 150;
function canonicalLng(lng: number, center: number = WORLD_CENTER_LNG): number {
  return lng + 360 * Math.round((center - lng) / 360);
}

/** 站点编号标记（当日模式：景点按游览顺序编号，与旧 DayMap 视觉一致） */
function numIcon(n: number, active = false) {
  const size = active ? 36 : 28;
  return L.divIcon({
    className: "sea-stickymap-marker",
    html: `<span style="
      display:grid;place-items:center;width:${size}px;height:${size}px;border-radius:999px;
      background:#0f766e;color:#ffffff;border:${active ? 4 : 2}px solid ${active ? "#dc2626" : "#ffffff"};
      font-weight:800;font-size:${active ? 15 : 13}px;line-height:1;
      box-shadow:0 2px 8px rgba(15,118,110,.4);
      ${active ? "animation:sea-pin-pulse 1.2s ease-in-out infinite;" : ""}
    ">${n}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function iconFor(kind: StickyMapKind, active = false, candidate = false) {
  // 候选：小一号灰色（2026-10-04 用户：预订页地图显示全部候选，与已收藏区分）
  const size = candidate ? 22 : active ? 46 : 32;
  const conf: Record<StickyMapKind, [string, string, string]> = {
    hotel: ["#1d4ed8", "#ffffff", "#1d4ed8"],
    restaurant: ["#ffffff", "#c2410c", "#ea580c"],
    attraction: ["#0f766e", "#ffffff", "#0f766e"],
    itinerary: ["#ffffff", "#4b5563", "#9ca3af"],
    airport: ["#7c3aed", "#ffffff", "#7c3aed"],
  };
  const [bg, fg, border] = conf[kind];
  const cBg = candidate ? "#9ca3af" : bg;
  const cBorder = candidate ? "#6b7280" : border;
  return L.divIcon({
    className: "sea-stickymap-marker",
    html: `<span style="
      display:grid;place-items:center;width:${size}px;height:${size}px;border-radius:999px;
      background:${cBg};color:${fg};border:${active ? 4 : 2}px solid ${active ? "#dc2626" : cBorder};
      font-size:${candidate ? 11 : active ? 20 : 15}px;line-height:1;
      box-shadow:0 2px 10px rgba(0,0,0,.3);
      ${active ? "animation:sea-pin-pulse 1.2s ease-in-out infinite;" : ""}
    ">${KIND_EMOJI[kind]}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

/**
 * 行动安排用地图点组装（从 ActionMapView 复制逻辑，避免与其正在进行的改动冲突）：
 * 收藏的酒店/餐厅/景点 + 详细行程里全部景点；itineraryCities 提供时只收录这些城市。
 */
export function buildItemsFromFavorites(
  favorites: { name: string; city: string; type: string }[],
  itineraryCities?: string[],
  /**
   * 是否收录详细行程里的全部景点（2026-10-04 Bug 3：行动安排页只有航班/酒店卡，
   * 行程景点标记永远不可见，传 false 去掉，别留死标记；默认 true 保持行程页行为）
   */
  includeItinerary: boolean = true,
): StickyMapItem[] {
  const out: StickyMapItem[] = [];
  const seen = new Set<string>();
  const allowedCities = itineraryCities ? new Set(itineraryCities) : null;

  const byCity = new Map<string, { name: string; type: string }[]>();
  for (const f of favorites) {
    if (!["hotel", "restaurant", "attraction"].includes(f.type)) continue;
    if (allowedCities && !allowedCities.has(f.city)) continue;
    if (!byCity.has(f.city)) byCity.set(f.city, []);
    byCity.get(f.city)!.push({ name: f.name, type: f.type });
  }
  // 2026-10-14 修复：旧实现遍历 CITY_COORDS 读 .zh，但其值是 [lat,lng] 元组、
  // .zh 恒为 undefined，第一段恒不命中；手写兜底表又缺槟城/吉隆坡/胡志明市/
  // 富国岛——这四城的收藏在地图组装时整组被跳过、静默缺钉。改用 cityCoords.ts
  // 全站共用的 CITY_ID_BY_ZH（12 城全覆盖，与 planner/详情页同一口径）。
  const cityIdOf = (zh: string): string | null => CITY_ID_BY_ZH[zh] ?? null;
  for (const [cityZh, list] of byCity) {
    const cityId = cityIdOf(cityZh);
    if (!cityId) continue;
    const places = placesForCity(cityId);
    for (const { name, type } of list) {
      const key = `${type}:${name}`;
      if (seen.has(key)) continue;
      let coord: { lat: number; lng: number } | undefined;
      if (type === "hotel")
        coord = places.hotels.find(
          (h) => h.name === name || h.name.includes(name) || name.includes(h.name),
        );
      else if (type === "restaurant")
        coord = places.restaurants.find(
          (r) => r.name === name || r.name.includes(name) || name.includes(r.name),
        );
      // 2026-10-10 用户：行动安排地图也要有所有景点的坐标——与 buildCandidateItems 同口径，
      // 景点走 4 级兜底链（精确 → MUST_BOOK 人工核验 → EXTRA 人工补 → 模糊匹配），不只精确匹配
      else coord = findStopCoord(name) ?? MUST_BOOK_COORDS[name] ?? EXTRA_ATTRACTION_COORDS[name] ?? findAttractionCoordFuzzy(name);
      if (coord) {
        seen.add(key);
        out.push({
          name,
          city: cityZh,
          kind: type as StickyMapKind,
          lat: coord.lat,
          lng: coord.lng,
        });
      }
    }
  }

  for (const d of days) {
    if (!includeItinerary) break;
    if (allowedCities && !allowedCities.has(d.city)) continue;
    for (const s of d.stops) {
      const key = `itinerary:${s.name}`;
      if (seen.has(key)) continue;
      // 2026-10-10 用户：同上，行程站点也走 4 级兜底链
      const coord = findStopCoord(s.name) ?? MUST_BOOK_COORDS[s.name] ?? EXTRA_ATTRACTION_COORDS[s.name] ?? findAttractionCoordFuzzy(s.name);
      if (coord) {
        seen.add(key);
        out.push({
          name: s.name,
          city: d.city,
          kind: "itinerary",
          lat: coord.lat,
          lng: coord.lng,
          note: `${d.date} ${d.title}`,
        });
      }
    }
  }
  return out;
}

/**
 * 需提前订票景点坐标兜底（2026-10-04 site-improve-hourly 补）。
 * 背景：findStopCoord 只收录行程站点名（精确匹配），MUST_BOOK 里 9/11 项查不到，
 * 导致预订页景点 tab / 行动安排页地图上备选景点大面积缺失（用户要求"备选景点要在地图上显示"）。
 * 以下坐标 2026-10-04 经 map.geocode 实查，full_address 逐条核对为景点本体（非同名商铺/街道）。
 * Siam Niramit 的坐标 2026-10-06 已补（见 EXTRA_ATTRACTION_COORDS）。
 */
const MUST_BOOK_COORDS: Record<string, { lat: number; lng: number }> = {
  "大象自然公园": { lat: 19.2144, lng: 98.85888 }, // Elephant Nature Park 主园区，Mae Taeng, Chiang Mai
  "Phuket Elephant Sanctuary": { lat: 8.02199, lng: 98.38852 }, // Paklok, Thalang, Phuket
  "夜间动物园": { lat: 1.40197, lng: 103.78799 }, // Night Safari, Mandai, Singapore
  "环球影城": { lat: 1.25407, lng: 103.82381 }, // Universal Studios Singapore, Sentosa
  "滨海湾花园": { lat: 1.28213, lng: 103.86372 }, // Gardens by the Bay, 18 Marina Gardens Dr
  "吉姆·汤普森之家": { lat: 13.74876, lng: 100.52848 }, // Jim Thompson House Museum, Pathum Wan, Bangkok
  "因他农国家公园": { lat: 18.53569, lng: 98.52234 }, // Doi Inthanon NP（1009 公路园内实查点）
  "The Hyundai Seoul 圣诞村": { lat: 37.5259638, lng: 126.9284184 }, // 2026-10-28 site-improve-hourly 补：此前该 MUST_BOOK 项（2026-10-27 才入清单）三层坐标表全缺、预订筛选/收藏地图静默缺钉；OSM Nominatim 实查 way 本体（shop/department_store，display_name「더현대 서울, 108, 여의대로, 여의동, 영등포구」逐字核对，圣诞村在商场 5 层 Sounds Forest、图示商场本体）；韩文查询只命中同名公交站 node、已弃用不取
  "首尔儿童博物馆 Seoul Children's Museum": { lat: 37.5507529, lng: 127.0776369 }, // 2026-10-28 site-improve-hourly 补：此前该 MUST_BOOK 项三层坐标表全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊匹配只查 stopCoords 亦不命中）、预订筛选/收藏地图静默缺钉；OSM Nominatim 韩文名「서울상상나라」实查 way 629148394 本体（building，display_name「서울상상나라, 능동로, 능동, 광진구」与 tour 研究地址广津区陵洞路 216·儿童大公园内逐项对上）；英文查询 0 结果、公园本体中心（37.5488862,127.0804753）为另一 way 已弃用不取，图示博物馆建筑本体非公园中心
  "Rajadamnern 泰拳场 · RWS": { lat: 13.7610018, lng: 100.5087556 }, // 2026-10-28 site-improve-hourly 补：此前该 MUST_BOOK 固定场馆项三层坐标表全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊匹配只查 stopCoords 亦不命中）、预订筛选/收藏地图静默缺钉；OSM Nominatim 英文名「Rajadamnern Stadium Bangkok」实查 way 176753957 本体（leisure/stadium，display_name「เวทีราชดำเนิน, ถนนพะเนียง, …แขวงวัดโสมนัส, เขตป้อมปราบศัตรูพ่าย, กรุงเทพมหานคร 10100」与 tour 研究「1945 年老牌拳场、离老城近」口径对上）；同名公交站 node（13.7607383,100.5081479）已弃用不取，图示拳场本体非车站。同轮复核另两项已覆盖不缺钉：Singapore Oceanarium 经 findStopCoord 精确命中 stopCoords 本体（1.2583525,103.820484）、137 Pillars 酒店烹饪课经模糊匹配命中 stopCoords 酒店内站（18.7918933,99.004047）
  "Tingly Thai 烹饪课": { lat: 13.72633, lng: 100.52265 }, // 2026-10-28 site-improve-hourly 补：此前该 MUST_BOOK 固定场馆项三层坐标表全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊匹配只查 stopCoords 亦不命中）、预订筛选/收藏地图静默缺钉；map.geocode 实查 relevance 100、FULL_ADDRESS 命中校名泰文「โรงเรียนสอนทำอาหารไทยทิงลี」本体，门牌 17/1 Soi Prachum, Suriyawong, Bang Rak, Bangkok 10500 与该校自到校集合口径（条目明写自行到校集合、不含接送；上午班 Wat Khaek 市场采购同在 Silom/Surawong 一带）逐项对上，图示学校本体。同轮实查其余 4 家 MUST_BOOK 缺钉烹饪课均有歧义不硬钉：蓝象普吉 geocode 只回 Rawai/Karon/Patong 分店、未命中普吉镇总督府邸本店；Smile Organic Farm 回古城 Sam Lan 办公室与 Mae On 农场两点；Zabb E Lee 回 Saraphi 点与条目竹屋口径待核；Jungle Flight 回 Loi Kroh 办公室与 Doi Saket 场地两点——均记 backlog 待帖级/官网地址核准后再钉
  "蓝象 Blue Elephant 烹饪课": { lat: 7.88609, lng: 98.38458 }, // 2026-10-28 site-improve-hourly 续补（上行待核队列首项结案）：此前该 MUST_BOOK 项三层表全缺、预订筛选/收藏地图静默缺钉；上轮只用店名查 geocode 才漂到 Rawai/Karon/Patong 分店，本轮带站内 research.ts 登记门牌「96 Krabi, Talat Nuea, Mueang Phuket 83000」实查 relevance 100、FULL_ADDRESS 命中泰文名本体（96 ถนนกระบี่, ตลาดเหนือ, ภูเก็ต 83000），与 tour 研究「普吉镇百年中葡老宅（原总督府邸）内上课」及 placeCoords 餐厅表 Blue Elephant exact 点（7.886068,98.38459、同楼餐厅）差约 3 米交叉一致，图示总督府邸本体（烹饪课与餐厅同楼）。同轮复核余 3 家仍不硬钉：Smile 两点（古城 Sam Lan 办公室 18.78693,98.98224 vs Mae On 农场 18.78943,99.25391）条目以农场课为准但接送/集合口径未坐实取舍；Zabb 只回 Saraphi 一点（18.70236,99.00362）与条目「古城 3km 内免费接送/竹屋」距离口径待核；Jungle Flight 只回 Doi Saket 场地（18.95249,99.29611、本轮未再回 Loi Kroh 办公室）但条目营地在 Doi Saket 的 Pa Miang、与 Thep Sadet 乡是否同一营地仍待帖级/官网核——均留 backlog
  "Smile Organic Farm 烹饪课": { lat: 18.78943, lng: 99.25391 }, // 2026-10-28 site-improve-hourly 续补（上两行待核队列第二项结案）：此前该 MUST_BOOK 项三层表全缺、预订筛选/收藏地图静默缺钉；两点取舍本轮坐实取农场本体——带「Mae On」查 map.geocode relevance 100、FULL_ADDRESS 命中泰文校名「โรงเรียนทำอาหารฟาร์มออร์แกนิก」本体（乡村公路 ชม.4040、On Nuea, Mae On, Chiang Mai 50130），与 tour 研究（chiangmai-tours §2.1）「农场在湄安（Mae On）方向、离古城约 45 分钟车程」逐项对上（该点距古城直线约 27.4 km 向东、公路里程更长与 45 分钟口径一致）；古城 Sam Lan 办公室点（4/1 Sam Lan Rd, Phra Sing，18.78693,98.98224，relevance 89）只是售票/办公室、上课不在那里，已弃用不取——与本表 ENP/Phuket Elephant Sanctuary「含接送仍钉活动场地本体」的既有口径一致（本课含 08:00–08:30 接送，研究里的「古城 3 km 内」是免费接送的酒店范围、非校址）。同轮复核余 2 家仍不硬钉：Zabb E Lee 仍只回 Saraphi Don Kaeo 一点（18.70236,99.00362，relevance 100、泰文校名本体）——本轮新注记：「古城 3 km 内免费接送」与 Smile 自家口径同为接送范围表述、不再构成校址矛盾，但竹屋本体是否即该点仍待帖级/官网地址终核，下轮优先结案；Jungle Flight 带 Pa Miang 查仍只回 Doi Saket Thep Sadet 点（18.95249,99.29611，relevance 81），与条目 Pa Miang 营地是否同一场地未坐实，续留 backlog
  "Zabb E Lee 烹饪课": { lat: 18.70236, lng: 99.00362 }, // 2026-10-28 site-improve-hourly 续补（待核队列第三项结案）：此前该 MUST_BOOK 项三层表全缺、预订筛选/收藏地图静默缺钉；本轮终核坐实取 Saraphi 竹屋本体——map.geocode relevance 100、FULL_ADDRESS 命中泰文校名本体（Don Kaeo, Saraphi, Chiang Mai 50140），与多家建筑媒体独立印证逐项对上：Chiangmai Life Architects 的竹屋馆群（The Bull 等，2023 年建成、校产地块介于大树与池塘之间、旁为稻田）所在地明确记为 Don Kaeo, Saraphi District（Luxuo／e-architect 2026-07-21 更新／MaterialDistrict 均同口径），正是条目所指「竹屋厨房」本体；古城点（Somphet Market／Sriphoom 一带，18.791665,98.993117）为早年校址／市场集合口径、上竹屋课不在那里，弃用不取——与 Smile 办公室点弃用先例一致；条目「古城 3 km 内免费接送」是接送范围表述、非校址，不构成矛盾，图示竹屋校址本体
  "Jungle Flight 丛林飞跃": { lat: 18.95249, lng: 99.29611 }, // 2026-10-28 site-improve-hourly 续补（待核队列最后一项结案，队列清零）：此前该 MUST_BOOK 项三层表全缺、预订筛选/收藏地图静默缺钉，争议只在营地属 Pa Miang 还是 Thep Sadet；本轮用渠道集合点 plus code 解码终核——Viator／Priceline 集合点 X73W+W6X, Tambon Pa Miang 解码为 18.95486,99.29561、Trazy 的 X73W+R98 解码为 18.95454,99.29595，两者与本点（map.geocode FULL_ADDRESS 命中泰文名本体，Moo 2, Thep Sadet, Doi Saket 50220）仅距约 0.23–0.27 km，属同一营地范围（Pa Miang 与 Thep Sadet 为相邻乡、集合点地址与 POI 登记乡名不同但坐标收敛），Klook 官方地址亦记 T.Pa Miang A.Doi Saket 50220 同区；古城 Loi Kroh 办公室点弃用不取，图示营地本体
};

/**
 * 非行程站点景点的坐标兜底（2026-10-06 用户抓包：预订页挑酒店地图普吉只显示 2 个景点；
 * 按"工作模型全局应用"同轮补齐曼谷/新加坡/清迈三行程城市，非行程城市暂不补）。
 * 背景：data.ts 景点名与行程站点名命名口径不一致，精确匹配在 8 城漏掉 58 个景点。
 * 坐标来源分两类：① 复用 stopCoords.ts 里已核验的行程站点坐标（同地异名）；
 * ② 2026-10-06 经 web 实查（Wikipedia / mapcarta-OSM / place listing），取景点本体（非同名商铺），
 * 双源交叉印证处已注明。诚实跳过（不编造）：皮皮岛（群岛无单点）、湄南河游船（线路无单点）。
 */
const EXTRA_ATTRACTION_COORDS: Record<string, { lat: number; lng: number }> = {
  // —— 普吉（2026-10-06 用户抓包"挑酒店地图普吉只显示 2 个景点"后补） ——
  "大佛": { lat: 7.827598, lng: 98.312853 }, // GeoHack/Wikipedia，Nakkerd Hill 山顶
  "查龙寺": { lat: 7.84625, lng: 98.3371 }, // mapcarta/OpenStreetMap
  "神仙半岛": { lat: 7.761831, lng: 98.305351 }, // place listing；Wikimedia Commons 7.7590,98.3033 交叉印证
  "卡塔诺伊海滩": { lat: 7.80657, lng: 98.29678 }, // mapcarta Ao Kata Noi 海湾中心
  "芭东 Bangla 路": { lat: 7.893274, lng: 98.298102 }, // 39 Soi Bangla Rd 沿街商户坐标
  "Siam Niramit": { lat: 7.932287, lng: 98.37563 }, // 官方站登记地址 55/81 Moo 5 的 place 坐标
  "Torry's Ice Cream 冰淇淋刨冰": { lat: 7.8854595, lng: 98.3892454 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前该目录景点四级坐标链全缺（findStopCoord 精确不命中——行程站名「Torry's Ice Cream 刨冰收尾（先确认打烊时间）」与目录标题不同；MUST_BOOK_COORDS/EXTRA 均无；模糊匹配 norm 后「torry'sicecream冰淇淋刨冰」与站名 norm「torry'sicecream刨冰收尾」互不包含），预订筛选/收藏地图静默缺钉（行程日地图因站名精确命中 stopCoords 922 点反而不缺）。坐标复用站内已核验点：stopCoords 922（2026-10-26 Nominatim 实查 Torry's Ice Cream Boutique node 本体，display_name 明写「16, ซอยรมณีย์（Soi Rommanee）」，与 data.ts 条目「老城店，16 Soi Rommanee 一带」逐字一致；此前 map.geocode 异址冲突已解除）。键用 data.ts 全标题。图示老城店本体。
  // —— 曼谷（同轮按"工作模型全局应用"补齐行程城市） ——
  "大皇宫 & 玉佛寺": { lat: 13.7493514, lng: 100.4918643 }, // 复用行程站点"大皇宫深度游"已核验坐标
  "卧佛寺 Wat Pho": { lat: 13.7463456, lng: 100.4927381 }, // 复用行程站点"卧佛寺与按摩"已核验坐标
  "恰图恰周末市场": { lat: 13.8002651, lng: 100.5511228 }, // 复用行程站点"恰图恰周末市集"已核验坐标（市场/市集同地）
  "伦披尼公园": { lat: 13.73056, lng: 100.54167 }, // Wikipedia Lumphini Park
  "金山寺": { lat: 13.75389, lng: 100.50833 }, // Wikipedia Wat Saket
  "Mahanakhon 天空步道": { lat: 13.72361, lng: 100.52833 }, // Wikipedia King Power Mahanakhon
  "Dib Bangkok · Giving Life 展": { lat: 13.712883, lng: 100.579767 }, // 2026-10-28 site-improve-hourly 补：此前该目录景点四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中），预订筛选/收藏地图静默缺钉；stopCoords 两处「故意不列」注记只针对行程站表（它已移出时间线、不是站），候选/收藏地图走本表。坐标为 Places 本体 exact 点（Art Museum，地址 111 Soi Sukhumvit 40 与博物馆官方新闻稿门牌一致）；交叉核验：带全址查 map.geocode 首位 FULL_ADDRESS 点（13.71359,100.58048，Soi Ban Kluai Tai/Phra Khanong/Khlong Toei 10110）距本体点约 100 米同巷，反查本体点 19–35 米内同为 Soi Ban Kluai Tai（素坤逸 40 巷当地名）/Rama IV 地址——三源收敛同一街区，弃用早前只按馆名查到的素坤逸街道级漂移点（13.66575,100.60379，Bang Na 段）
  "Bangkok Kunsthalle《午夜之光》Bas Jan Ader 个展": { lat: 13.740376, lng: 100.514865 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中），预订筛选/收藏地图静默缺钉。坐标为 Places 本体 exact 点（place_id 6950698324979585，Art Gallery/Art Museum，地址 599 Pantachit Alley, Pom Prap Sattru Phai 10100，未关闭）；交叉核验：map.geocode「Bangkok Kunsthalle」首位 FULL_ADDRESS 点（13.74052,100.51489，Soi Phanthachit 同区 10100，relevance 95）距本体点约 16 米同巷；Wikipedia/FLO/Trip.com 门牌 599 Soi Pantachit/Phantha Chit 一致——三源收敛同一馆址。键用 data.ts 全标题（展名在题内），馆址固定、展期 2026-10-14 至 2027-01-10 覆盖行程曼谷日
  "Watchara 泰拳团课": { lat: 13.74367, lng: 100.55094 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 无 Watchara 相关站），预订筛选/收藏地图静默缺钉。坐标为 map.geocode「Watchara MuayThai Gym Sukhumvit Bangkok」实查 FULL_ADDRESS 点（泰文馆名 วัชรมวยไทยยิม，Sukhumvit 1, Khlong Toei Nuea, Watthana 10110，relevance 99，与 data.ts 条目「Sukhumvit 馆」一致）；交叉核验：反查本点 16 米内命中同一 Sukhumvit 1 门牌（3 Sukhumvit 1），距 Rosewood Bangkok（13.7435351,100.548994）约 210 米、与研究「离酒店近」口径一致；弃用同巷另一家 MF 拳馆点（relevance 74）。键用 data.ts 全标题。同轮 FITFAC 仍不硬钉：11 家分店、Ploenchit/Wireless 两点（13.74305,100.55003／13.74155,100.54895）并存且下单按酒店就近分店派送，钉任一分店都可能误导，续留待核
  "大城府 Ayutthaya 古城遗迹": { lat: 14.34778, lng: 100.56056 }, // Wikipedia UNESCO Historic City of Ayutthaya
  "丹嫩沙多水上市场+美功铁道": { lat: 13.51933, lng: 99.95928 }, // mapcarta/OSM 丹嫩沙多水上市场；美功铁道市场在 Samut Songkhram，单点仅标水上市场
  // —— 新加坡 ——
  "新加坡动物园与Bird Paradise": { lat: 1.403782, lng: 103.79414 }, // Wikipedia Singapore Zoo；Bird Paradise 同属万态片区相邻
  "小印度": { lat: 1.30667, lng: 103.84972 }, // Wikipedia Little India MRT
  "娘惹博物馆 Peranakan Museum": { lat: 1.29428, lng: 103.84909 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 无娘惹相关站；data.ts 另一「娘惹博物馆」为槟城条目属冻结城市、本轮只钉新加坡馆），预订筛选/收藏地图静默缺钉。坐标为 map.geocode 带馆名+门牌实查 FULL_ADDRESS 点（Peranakan Museum, 39 Armenian St, Singapore 179941，relevance 100，与 data.ts 条目「亚美尼亚街」一致）；交叉核验：反查本点命中同一 39 Armenian St 门牌，21–24 米内邻点均为 47 Armenian St 同街门牌——本体精度确认，弃用街道级漂移点。键用 data.ts 全标题
  "圣淘沙缆车 SkyPass": { lat: 1.26449, lng: 103.81869 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 只有富国岛跨海缆车异地同类项），预订筛选/收藏地图静默缺钉。坐标为 map.geocode 带门牌实查 FULL_ADDRESS 点（Harbourfront Tower Two, 3 Harbourfront Pl, Singapore 099254，relevance 100）+反查同址印证；多源（ticketlens/cablecarsingapore/sassymamasg）一致记港湾站即 HarbourFront Tower Two（3 HarbourFront Place #01-02），与 data.ts 条目“从港湾站 HarbourFront 上车，别从花柏山站爬陡坡”逐项对上。键用 data.ts 全标题；图示为两线共用港湾上车站本体、非全线，注记在案以免误读为单点景点
  "史努比图书馆 Snoopy Library": { lat: 1.30075, lng: 103.84505 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 无 Plaza Singapura 相关站），预订筛选/收藏地图静默缺钉；图书馆在 Plaza Singapura L3、图示商场本体。坐标为 map.geocode 带门牌实查 FULL_ADDRESS 点（Plaza Singapura, 68 Orchard Rd, Singapore 238839，relevance 100，与 data.ts 条目「Plaza Singapura Level 3（多美歌一带）」一致）；交叉核验：反查本点命中同一 68 Orchard Rd 门牌。键用 data.ts 全标题，档期 2026-10-27 至 2027-09-19 覆盖行程新加坡日
  "Magnum 冰淇淋海滩乐园 HIIT THE BEACH": { lat: 1.24621, lng: 103.82537 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 只有西乐索一带的「圣淘沙海滩轻走」站），预订筛选/收藏地图静默缺钉。坐标为 map.geocode「Palawan Beach, Sentosa, Singapore」实查 FULL_ADDRESS 点（Palawan Beach, Tanjong Beach Walk, Singapore 098945，relevance 100，与 data.ts 条目「Palawan Beach 巴拉湾海滩」一致）；交叉核验：反查本点命中同一巴拉湾海滩门牌，且距西乐索站（1.2516244,103.8186878）约 900 米、确为另一片海滩未串位。键用 data.ts 全标题；图示巴拉湾海滩一带（限时沙滩活动、非固定摊位精确点），档期 2026-10-24 至 2027-01-31 覆盖行程新加坡日
  // —— 清迈 ——
  "周日步行街": { lat: 18.78821, lng: 98.98799 }, // mapcarta/OSM Sunday Market (Walking Street)
  "Baan Kang Wat": { lat: 18.77631, lng: 98.94836 }, // mapcarta/OSM
  "乌蒙寺": { lat: 18.7831833, lng: 98.9513083 }, // Wikipedia Wat Umong
  "瓦洛洛市场": { lat: 18.790239, lng: 99.000628 }, // place listing，Wichayanon Rd
  "POP MART 小野 Hirono 清迈快闪店": { lat: 18.80224, lng: 98.96728 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 无 MAYA 相关站），预订筛选/收藏地图静默缺钉；快闪在 MAYA 商场 G 层、图示商场本体（同 Pokémon Center Bangkok 取 CentralWorld 本体先例）。坐标为 map.geocode 带门牌实查 FULL_ADDRESS 点（เมญ่า ไลฟ์สไตล์ ช็อปปิ้ง เซ็นเตอร์，55 Huay Kaew Rd, Moo 5, Chang Phueak 50300，与 data.ts 条目门牌 55 Moo 5 逐字一致）；交叉核验：同法实查 One Nimman 本体（1 Nimmanhaemin Rd，relevance 100）距本点约 250 米正南，与条目「宁曼路口、One Nimman 对面一带」一致；弃用同名北侧点（18.80864,98.95456，Moo 1、距 One Nimman 约 1.5 km，非对面口径）。键用 data.ts 全标题，快闪档期 2026-11-05 至 2027-01-10 覆盖行程清迈日
  "Lannatique 一期 · Lanna Garden": { lat: 18.78666, lng: 99.001 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 无 Lannatique 相关站），预订筛选/收藏地图静默缺钉。坐标为 map.geocode「Lannatique Chiang Mai Chang Klan Road」实查 FULL_ADDRESS 点（ตลาดแลนนาติก，Chang Klan Rd, Chang Klan, Chiang Mai 50100，relevance 98）；交叉核验：反查本点命中同一长康路 27 号门牌，距 137 Pillars 酒店内站（18.7918933,99.004047）约 664 米，与 data.ts 条目「Kalare 地块、长康路夜市旁」「与 137 Pillars 同侧、离瓦洛洛近」一致；弃用素贴同名「Lanna Garden」点（18.80483,98.9605，距本点约 4.7 km，非长康路夜市区）。键用 data.ts 全标题
  "古树公园 Changthong Heritage Park": { lat: 18.86214, lng: 98.9918 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 无古树相关站），预订筛选/收藏地图静默缺钉。坐标为 map.geocode「Changthong Heritage Park Chiang Mai」实查 FULL_ADDRESS 点（ฉางทอง เฮอริเทจ พาร์ค，Burasiri San Phi Suea, Moo 6, Don Kaeo, Mae Rim, Chiang Mai 50180，relevance 95）；交叉核验：反查本点命中同一泰文园名本体，Places 精确点（18.861834,98.992319）距本点约 64 米同园，Seasia/TripAdvisor 均记 San Phi Suea／三环路 121／距古城约 8 公里，与 data.ts 条目「离古城有距离、需打车」一致；弃用素贴村庄街道级同名点（18.76264,98.96063 等，STREET 级非公园本体）。键用 data.ts 全标题
  // —— 首尔（2026-10-14 site-improve-hourly 补：覆盖率审计实锤首尔 15 个景点仅
  // 星空图书馆靠模糊匹配命中、其余 14 个在候选/收藏地图上全缺钉。坐标来源分两类：
  // ① 复用 stopCoords.ts 里已核验的行程站点坐标（同地异名）；
  // ② 2026-10-14 经 OSM Nominatim 实查，display_name 逐条核对为景点/街区本体） ——
  "明洞 Myeongdong": { lat: 37.5608977, lng: 126.9863762 }, // ① 复用行程站点"明洞逛街"已核验坐标
  "南山首尔塔 N Seoul Tower": { lat: 37.55127, lng: 126.9882805 }, // ① 复用行程站点"南山首尔塔夜景"已核验坐标
  "仁寺洞 Insadong": { lat: 37.5732303, lng: 126.9869357 }, // ① 复用行程站点"北村韩屋村 · 仁寺洞"已核验坐标（图示仁寺洞）
  "景福宫 Gyeongbokgung": { lat: 37.579754, lng: 126.9766818 }, // ② Nominatim 경복궁（historic/castle，钟路区宫廷洞）
  "北村韩屋村 Bukchon": { lat: 37.5823919, lng: 126.9858648 }, // ② Nominatim 북촌한옥마을（tourism/attraction，嘉会洞北村路12街）
  "三清洞 Samcheong-dong": { lat: 37.58964, lng: 126.98112 }, // ② Nominatim 삼청동（place/quarter，钟路区）
  "益善洞 Ikseon-dong": { lat: 37.5728498, lng: 126.9895151 }, // ② Nominatim Ikseondong Hanok Village（tourism/attraction，水票路28街）
  "东大门设计广场 DDP": { lat: 37.5670686, lng: 127.009899 }, // ② Nominatim 동대문디자인플라자（building，乙支路281号）
  "弘大 Hongdae": { lat: 37.5544418, lng: 126.9225125 }, // ② Nominatim 홍대거리（place/neighbourhood，西桥洞）
  "圣水洞 Seongsu-dong": { lat: 37.54541, lng: 127.05359 }, // ② Nominatim 성수역（圣水站，峨嵯山路；景点条目以圣水站为逛街起点，同条目正文口径）
  "汝矣岛汉江公园": { lat: 37.5256731, lng: 126.9360586 }, // ② Nominatim 여의도한강공원（leisure/park，永登浦区）
  "广藏市场 Gwangjang Market": { lat: 37.5697826, lng: 127.0006548 }, // ② Nominatim Gwangjang Market（amenity/marketplace，昌庆宫路12街）
  "梨泰院 Itaewon": { lat: 37.53842, lng: 126.992 }, // ② Nominatim 이태원동（place/quarter，龙山区梨泰院洞）
  "乐天世界 Lotte World": { lat: 37.5111041, lng: 127.0982333 }, // ② Nominatim 롯데월드（tourism/theme_park，奥林匹克路240号）
  "韩服体验 · Hanboknam 短租": { lat: 37.5762329, lng: 126.9733124 }, // 2026-10-28 site-improve-hourly 补（类别5/2）：固定场馆缺钉总表续项，此前该目录景点四级坐标链全缺（findStopCoord/MUST_BOOK_COORDS/EXTRA 均无、模糊不命中——stopCoords 只有景福宫宫点，无韩服店站），预订筛选/收藏地图静默缺钉。坐标为该店景福宫分店集合点：多源同记门牌 133-5 Sajik-ro（사직로 133-5，钟路区，邮编 03053，B1~2 层）＋景福宫站 3 号线 4 号出口步行 1 分钟——TripAdvisor 店铺页、创途 Creatrip 分店表、Klook/Lemon8 实测帖三源门牌逐字一致；本点距站内核验宫点（37.579754,126.9766818）约 500 米、位处宫西站旁，与“站旁店”口径一致；注意与北村分店点（37.5798,126.9847，安国站 2 号出口一带）区分，本条目明写景福宫店、只钉景福宫分店不用北村点。本轮 map.geocode 对首尔查询（含景福宫站名）均回空、无法作 geocode 交叉印证，坐标来源如实记为 tour 集合点、非 geocode/Places 本体点；同轮 Jdot Tree（西大门 vs 钟路区地址冲突未解）、Seasons of Neighbors（无店铺本体核准）、FITFAC（多分店）、芭东泰拳观赛（两拳场并存）、游船与出海团（线路/群岛无单点）仍不硬钉，续留待核
  // 广州景点（2026-12-26 全站审计补）：WGS84 区域级近似，未逐条地理编码核验，
  // 此前广州景点在预订筛选/收藏地图静默缺钉；导航以地图 App 搜全名为准。
  "长隆野生动物世界": { lat: 23.0056, lng: 113.3093 },
  "长隆飞鸟乐园": { lat: 22.990, lng: 113.290 },
  "广州塔": { lat: 23.1092, lng: 113.3191 },
  "海心沙亚运公园": { lat: 23.114, lng: 113.315 },
  "沙面岛": { lat: 23.104, lng: 113.238 },
  "永庆坊": { lat: 23.116, lng: 113.235 },
  "陈家祠": { lat: 23.129, lng: 113.247 },
  "花城广场": { lat: 23.118, lng: 113.321 },
  "广州白云国际机场": { lat: 23.392, lng: 113.298 },
  // 诚实跳过（不编造）：皮皮岛（群岛无单点）、湄南河游船（线路无单点）
};

/**
 * 候选酒店/餐厅（2026-10-04 用户：预订页地图要看到全部候选，不只已收藏的）。
 * 返回指定城市（中文名）在 cityPlaces 里的全部酒店+餐厅，标 candidate:true。
 * 调用方负责与已收藏去重（同 key 的已收藏优先）。
 */
export function buildCandidateItems(cities: string[]): StickyMapItem[] {
  const out: StickyMapItem[] = [];
  const zhToId: Record<string, string> = {
    "新加坡": "singapore", "曼谷": "bangkok", "清迈": "chiangmai",
    "普吉": "phuket", "首尔": "seoul", "北京": "beijing", "西安": "xian",
    "槟城": "penang", "吉隆坡": "kualalumpur", "胡志明市": "hochiminh", "富国岛": "phuquoc", "广州": "guangzhou",
  };
  for (const zh of cities) {
    const id = zhToId[zh];
    if (!id) continue;
    const places = placesForCity(id);
    for (const h of places.hotels) {
      out.push({ name: h.name, city: zh, lat: h.lat, lng: h.lng, kind: "hotel", candidate: true, note: "候选酒店" });
    }
    for (const r of places.restaurants) {
      out.push({ name: r.name, city: zh, lat: r.lat, lng: r.lng, kind: "restaurant", candidate: true, note: "候选餐厅" });
    }
    // 2026-10-04 用户：预订页地图要显示该城市 ALL 景点（不是只卖票的11个），
    // 才能判断餐厅/酒店位置是否合理。有坐标的才收录（精确 → 人工核验 → 模糊匹配兜底）。
    for (const a of attractions) {
      if (a.city !== zh) continue;
      const coord = findStopCoord(a.name) ?? MUST_BOOK_COORDS[a.name] ?? EXTRA_ATTRACTION_COORDS[a.name] ?? findAttractionCoordFuzzy(a.name);
      if (coord) {
        out.push({ name: a.name, city: zh, lat: coord.lat, lng: coord.lng, kind: "attraction", candidate: true, note: "景点" });
      }
    }
  }
  return out;
}

interface StickyMapBarProps {
  items: StickyMapItem[];
  /** 当前屏幕中央的城市（中文名）：高亮该城的点并飞过去；null 时不动作。
      activeItemKeys 非 null 时项目级高亮优先，此字段仅用于标题副文案 */
  activeCity: string | null;
  /** bar 上显示的副标题，如 "D9 · 新加坡" */
  activeLabel?: string;
  /**
   * 点选高亮（2026-10-04 用户裁决：废弃滚动侦测，改点卡片高亮）：
   * 非空数组 = 用户点选了某张卡片，只显示该卡片对应的点（航班卡=两机场+连线）；
   * null/undefined/空数组 = 未点选，全部显示（行程页旧的城市级行为此时仍按 activeCity 走）。
   */
  activeItemKeys?: string[] | null;
  /** 航班航线（出发/到达机场标记 + 紫色连线），key 与卡片关联 */
  flightRoutes?: FlightRoute[];
  /**
   * 当日路线（2026-10-04 用户：行程页点某天卡片后，顶栏地图只显示这一天的站点+连线）。
   * 非 null 时进入当日模式：概览 markers 与航线层隐藏，只显示当日的 stops + 按序连线。
   */
  activeDayRoute?: DayRoute | null;
  /**
   * 外部展开信号（2026-10-04 用户：点卡片时自动展开地图）：数字递增时若面板折叠则展开。
   * 不传则无此行为。
   */
  expandSignal?: number;
  /**
   * 标记点被点击时（2026-10-04 用户：地图里的文字加详细信息链接，点击跳转到对应文字位置）：
   * 弹窗里的"查看详情"链接被点时调用，传 marker 的 key（如 hotel:新加坡:Raffles Singapore）。
   * 父组件负责滚到对应卡片。
   */
  onMarkerSelect?: (key: string) => void;
  title?: string;
  defaultCollapsed?: boolean;
  /** localStorage key：记住折叠状态（alwaysVisible 时忽略） */
  storageKey?: string;
  /** 高度变化回调（父组件用它叠放其他 sticky 条） */
  onHeightChange?: (h: number) => void;
  /** 2026-10-04 用户反馈三层吸顶打架：为 true 时地图不吸顶，随页面滚动 */
  disableSticky?: boolean;
  /** 常显模式：地图一直显示，不提供折叠按钮（2026-10-03 晚用户：行程页地图常显） */
  alwaysVisible?: boolean;
  /**
   * 外部指定的吸顶 top（px）。不传时内部按顶栏高度算。
   * 2026-10-04 用户：预订页地图被二级菜单盖住——地图 sticky top 必须 = 顶栏 + 二级菜单，
   * 由 BookingsPage 把算好的值传进来。
   */
  stickyTop?: number;
  /**
   * 点选卡片时是否缩放到该点（默认 true）。
   * 2026-10-04 用户：预订页酒店/餐厅地图要点"全景思维"——显示该城全部酒店+全部景点，
   * 点某张卡只高亮它，不许把地图缩放到只剩一个点。传 false 关闭缩放。
   */
  selectZoom?: boolean;
  /**
   * @deprecated 2026-10-04 用户：其他地图都不需要自动标注机场，此 prop 废弃保留仅防旧调用报错。
   */
  keepAirportsInSelect?: boolean;
}

/** 城市名标签样式（2026-10-16 用户：地图上要把每个城市显示出来）——常显，不受景点名开关影响 */
const CITY_PIN_CSS = `
.sea-city-pin{background:none;border:none}
.sea-city-pin span{display:block;transform:translateY(-26px);background:rgba(19,78,74,.93);color:#fff;font-size:12.5px;font-weight:700;border-radius:999px;padding:2px 10px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.25);text-align:center}
`;
function ensureCityPinCss() {
  if (document.querySelector("style[data-sea-city-pin]")) return;
  const el = document.createElement("style");
  el.setAttribute("data-sea-city-pin", "");
  el.textContent = CITY_PIN_CSS;
  document.head.appendChild(el);
}

export default function StickyMapBar({
  items,
  activeCity,
  activeLabel,
  activeItemKeys = null,
  flightRoutes = [],
  activeDayRoute = null,
  expandSignal,
  title = "🗺️ 地图",
  defaultCollapsed = true,
  storageKey,
  onHeightChange,
  alwaysVisible = false,
  stickyTop,
  disableSticky,
  selectZoom = true,
  onMarkerSelect,
}: StickyMapBarProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef(new Map<string, L.Marker>());
  /** 城市名标签标记（常显，与景点标记分开管理） */
  const cityLabelsRef = useRef<L.Marker[]>([]);
  const onMarkerSelectRef = useRef<((key: string) => void) | undefined>(undefined);
  onMarkerSelectRef.current = onMarkerSelect;
  const selKindRef = useRef<string | null>(null);
  const itemByKeyRef = useRef(new Map<string, StickyMapItem>());
  // 航线层：连线按航线 key 存；机场标记按 IATA code 全站唯一（规范经度已统一世界副本，
  // 同一机场不可能出现两次，2026-10-04 点选重构根治 DOM 重复）
  interface RouteAirportEntry {
    marker: L.Marker;
    ap: AirportInfo;
    latlng: L.LatLng;
    /** 哪些航线用到该机场 + 每条航线的角色（出发/到达），用于显隐与 popup */
    roles: Map<string, "dep" | "arr">;
  }
  const routeLayersRef = useRef<{
    lines: Map<string, L.Polyline>;
    airports: Map<string, RouteAirportEntry>;
  }>({ lines: new Map(), airports: new Map() });
  // show-all 下航线首次就绪时适配一次全景，之后不再打扰用户缩放/点选
  const routesFittedRef = useRef(false);
  // 当日路线层：站点 markers（景点按序编号）+ 按序连线；进入当日模式时重建
  const dayLayersRef = useRef<{
    entries: Map<string, { marker: L.Marker; kind: StickyMapKind; num: number; name: string }>;
    line: L.Polyline | null;
  }>({ entries: new Map(), line: null });
  // activeItemKeys 每次 render 都是新数组引用，用排序签名去重，避免无意义重飞
  const activeSig = activeItemKeys && activeItemKeys.length ? [...activeItemKeys].sort().join("|") : null;
  // 点选模式：非空选择 = 只显示被选中的；空/null = 全部显示
  const itemMode = activeSig !== null;

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    // 常显模式：永不折叠，忽略 storageKey/defaultCollapsed
    if (alwaysVisible) return false;
    if (storageKey) {
      try {
        const v = localStorage.getItem(storageKey);
        if (v === "0") return false;
        if (v === "1") return true;
      } catch {
        /* 忽略 */
      }
    }
    return defaultCollapsed;
  });
  // 地图懒初始化：折叠模式下首次展开时才创建 Leaflet（display:none 容器里初始化会导致首展视图错乱）；
  // 常显模式直接初始化（容器初始即有尺寸）
  const [mapReady, setMapReady] = useState(!collapsed);
  /** 桌面端地图加高（2026-10-16 用户：电脑上吸顶地图只有 180px 一条，太窄太矮） */
  const [wide, setWide] = useState<boolean>(
    () => typeof window !== "undefined" && window.innerWidth >= 1024,
  );
  useEffect(() => {
    const onR = () => setWide(window.innerWidth >= 1024);
    window.addEventListener("resize", onR);
    return () => window.removeEventListener("resize", onR);
  }, []);
  // 景点名称标签开关（2026-10-04 用户：默认不显示，标题栏开关控制；状态持久化）
  const labelStorageKey = storageKey ? `${storageKey}:labels` : "stickymap:labels";
  const [showLabels, setShowLabels] = useState<boolean>(() => {
    try {
      return localStorage.getItem(labelStorageKey) === "1";
    } catch {
      return false;
    }
  });
  const showLabelsRef = useRef(showLabels);
  const [topPx, setTopPx] = useState(0);

  // sticky top：优先用外部传入的 stickyTop（预订页：顶栏+二级菜单），否则动态测量顶栏
  useEffect(() => {
    if (stickyTop != null) {
      setTopPx(stickyTop);
      return;
    }
    const sync = () => {
      const header = document.querySelector("header.sticky");
      setTopPx(header ? Math.round(header.getBoundingClientRect().height) : 0);
    };
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [stickyTop]);

  // 高度变化上报
  useEffect(() => {
    if (!onHeightChange || !wrapRef.current) return;
    const el = wrapRef.current;
    const ro = new ResizeObserver(() => {
      onHeightChange(Math.round(el.getBoundingClientRect().height));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeightChange]);

  const toggle = () => {
    if (alwaysVisible) return; // 常显模式无折叠
    const nv = !collapsed;
    setCollapsed(nv);
    // 2026-10-04 根治：收起→展开白屏/报错的根子是 Leaflet 实例在 display:none 里
    // 反复 invalidateSize 也救不回来。改打法：收起直接销毁地图实例，
    // 展开时重建一个干净的（容器此时已有真实尺寸，一次初始化成功）。
    // 错误边界保留作最后一道兜底。
    setMapReady(!nv);
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, nv ? "1" : "0");
      } catch {
        /* 忽略 */
      }
    }
  };

  // 外部展开信号：点卡片时自动展开地图面板（常显模式无折叠，直接忽略）
  const lastExpandSigRef = useRef(0);
  useEffect(() => {
    if (alwaysVisible) return;
    if (expandSignal != null && expandSignal > lastExpandSigRef.current) {
      lastExpandSigRef.current = expandSignal;
      setCollapsed(false);
      setMapReady(true); // 重建干净的地图实例（根治打法，见 toggle）
    }
  }, [expandSignal, alwaysVisible]);

  // 名称标签显隐（2026-10-04 用户：默认不显示，标题栏"名称"开关控制；
  // 替代旧的 zoom>=14 自动显示口径）。zoomend 监听只绑一次，用 ref 读最新开关值避免闭包过期。
  // 2026-10-04 真站：航线标记是 flightRoutes 异步到达后（重）建的，updateLabels 只在 zoomend/400ms 跑一次，
  // 重建后 tooltip 永远停在 opacity 0。改为组件级函数，markers/航线层每次（重）建后都调一次。
  /** 候选标按缩放显隐（2026-10-04 用户：总览时 130+ 候选糊成一片看不见；zoom>=10 才显示） */
  const refreshCandidateVisibility = () => {
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    const show = z >= 10;
    markersRef.current.forEach((m, key) => {
      const it = itemByKeyRef.current.get(key);
      if (!it?.candidate) return;
      // 被选中的候选保持可见（选择优先于缩放阈值）
      const el = m.getElement();
      if (!el) return;
      el.style.display = show ? "" : "none";
    });
  };
  const refreshLabelVisibility = () => {
    const map = mapRef.current;
    if (!map) return;
    const show = showLabelsRef.current;
    map.eachLayer((layer: unknown) => {
      const m = layer as L.Marker;
      if (m.getTooltip) {
        const tip = m.getTooltip();
        const el = tip && tip.getElement();
        // tooltip 是独立 DOM（不在 marker 元素内）；setVis 用 opacity:0 藏 marker
        // （2026-10-04 从 display:none 改为淡入淡出），这里必须按同一口径判断，
        // 否则当日模式/点选模式下被隐藏标记的标签会飘在地图上。
        const markerEl = m.getElement && m.getElement();
        const markerVisible = !markerEl || (markerEl as HTMLElement).style.opacity !== "0";
        if (el) (el as HTMLElement).style.opacity = show && markerVisible ? "1" : "0";
      }
    });
  };

  // 名称开关变化：持久化 + 立即刷新标签显隐
  useEffect(() => {
    showLabelsRef.current = showLabels;
    try {
      localStorage.setItem(labelStorageKey, showLabels ? "1" : "0");
    } catch {
      /* 忽略 */
    }
    refreshLabelVisibility();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLabels]);

  // 地图初始化（一次，懒：首次展开后容器有真实尺寸才创建，避免 display:none 里初始化）
  useEffect(() => {
    if (!mapReady || !mapEl.current || mapRef.current) return;
    const map = L.map(mapEl.current, { zoomControl: true, scrollWheelZoom: false });
    mapRef.current = map;
    addAmapTiles(map);
    // 初始视图：太平洋为中心的概览；航线层就绪后会 fit 到全部航线（routesFittedRef 只做一次）
    map.setView([30, 150], 3);
    const ro = new ResizeObserver(() => map.invalidateSize());
    if (mapEl.current) ro.observe(mapEl.current);
    map.on("zoomend", refreshLabelVisibility);
    map.on("zoomend", refreshCandidateVisibility);
    const t = setTimeout(() => { refreshLabelVisibility(); refreshCandidateVisibility(); }, 400);
    return () => {
      clearTimeout(t);
      map.off("zoomend", refreshLabelVisibility);
      map.off("zoomend", refreshCandidateVisibility);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady]);

  // markers 重建（items 变化时）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current.clear();
    cityLabelsRef.current.forEach((m) => m.remove());
    cityLabelsRef.current = [];
    itemByKeyRef.current.clear();
    const latlngs: L.LatLng[] = [];
    const seen = new Set<string>();
    const addMarker = (it: StickyMapItem) => {
      const key = stickyItemKey(it.kind, it.city, it.name);
      if (seen.has(key)) return;
      seen.add(key);
      const ll = LL(it.lat, it.lng);
      latlngs.push(ll);
      const marker = L.marker(ll, { icon: iconFor(it.kind, false, !!it.candidate) })
        .bindPopup(
          `<b>${it.name}</b><br/>${KIND_EMOJI[it.kind]} ${it.city}${it.note ? `<br/><span style="color:#6b7280;font-size:12px">${it.note}</span>` : ""}<br/><a href="#" data-detail-key="${key}" style="color:#0d9488;font-size:13px;font-weight:600">查看详情 →</a>`,
        )
        .addTo(map);
      // 2026-10-04 用户：弹窗里的"查看详情"点一下，页面滚到对应卡片
      marker.on("popupopen", (e: any) => {
        const el = e.popup?.getElement?.() as HTMLElement | undefined;
        const link = el?.querySelector?.("[data-detail-key]") as HTMLElement | null;
        if (link && !(link as any)._detailBound) {
          (link as any)._detailBound = true;
          link.addEventListener("click", (ev) => {
            ev.preventDefault();
            const k = link.getAttribute("data-detail-key");
            if (k) onMarkerSelectRef.current?.(k);
          });
        }
      });
      marker.bindTooltip(it.name, {
        permanent: true,
        direction: "top",
        offset: [0, -20],
        className: "sea-stickymap-label",
        opacity: 0,
      });
      markersRef.current.set(key, marker);
      itemByKeyRef.current.set(key, it);
    };
    for (const it of items) addMarker(it);
    // 城市名标签（2026-10-16 用户：地图上要显示每个城市）——每个所涉城市在市中心放一个常显地名牌，
    // 不受景点名开关影响；纯展示、不可点，避免和景点标记抢交互。
    ensureCityPinCss();
    {
      const citySeen = new Set<string>();
      for (const it of items) {
        if (citySeen.has(it.city)) continue;
        citySeen.add(it.city);
        const cid = CITY_ID_BY_ZH[it.city];
        const cc = cid ? CITY_COORDS[cid] : undefined;
        if (!cc) continue;
        const lm = L.marker(LL(cc[0], cc[1]), {
          interactive: false,
          keyboard: false,
          zIndexOffset: 900,
          icon: L.divIcon({
            className: "sea-city-pin",
            html: `<span>${it.city}</span>`,
            iconSize: [0, 0],
          }),
        }).addTo(map);
        cityLabelsRef.current.push(lm);
      }
    }
    // 2026-10-04 用户：其他地图都不需要自动标注机场。只有每日行程有坐飞机才标机场
    // （走 activeDayRoute.stops，由 ItineraryDayCard 按转场日显式加入），航班走 flightRoutes 航线层。
    // 此处不再自动加机场。
    if (latlngs.length === 1) map.setView(latlngs[0], 13);
    else if (latlngs.length > 1) {
      // 2026-10-04 用户：每次打开页面要是全局 view（所有酒店都在视野里）。
      // 用 fitBounds 显示全部，不定死 zoom 14。
      map.fitBounds(L.latLngBounds(latlngs).pad(0.05));
    }
    refreshLabelVisibility(); // 2026-10-04 真站：markers 重建后 tooltip 重置为 opacity 0，立即按当前 zoom 恢复
    refreshCandidateVisibility(); // 2026-10-04：重建后按当前 zoom 决定候选标显隐
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, mapReady]);
  // 2026-10-04 修：点选（activeItemKeys）变化不许重建 markers——高亮 effect 已负责更新图标，
  // 重建会导致闪烁和时序错乱。markers 只随 items/mapReady 重建。
  // 2026-10-04 用户：其他地图不再自动加机场（keepAirportsInSelect 废弃）。

  // 航班航线层（2026-10-04 点选重构）：
  // - 每个机场按 IATA code 全站唯一标记，位置取规范经度（太平洋世界副本），DOM 重复从根子上消失
  // - 每条航线 = 紫色虚线连线（规范经度下自动走太平洋短路径）
  // - 点选某航班卡时高亮 effect 只显示该航线；未点选时全部显示
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const layers = routeLayersRef.current;
    layers.lines.forEach((l) => l.remove());
    layers.airports.forEach((a) => a.marker.remove());
    layers.lines.clear();
    layers.airports.clear();
    if (!flightRoutes.length) return;
    const routeNameOf = (key: string) => flightRoutes.find((x) => x.key === key)?.name ?? key;
    /** 规范坐标（code → 唯一位置，多条航线共用） */
    const canon = new Map<string, { ap: AirportInfo; lat: number; lng: number }>();
    const canonOf = (city: string) => {
      const ap = airportForCity(city);
      if (!ap) return null;
      let c = canon.get(ap.code);
      if (!c) {
        c = { ap, lat: ap.lat, lng: canonicalLng(ap.lng) };
        canon.set(ap.code, c);
      }
      return c;
    };
    const ensureAirport = (
      c: { ap: AirportInfo; lat: number; lng: number },
      role: "dep" | "arr",
      routeKey: string,
    ) => {
      let entry = layers.airports.get(c.ap.code);
      if (!entry) {
        const marker = L.marker(LL(c.lat, c.lng), { icon: iconFor("airport") })
          .bindTooltip(`${c.ap.name}（${c.ap.code}）`, {
            permanent: true,
            direction: "top",
            offset: [0, -20],
            className: "sea-stickymap-label",
            opacity: 0,
          })
          .addTo(map);
        entry = { marker, ap: c.ap, latlng: LL(c.lat, c.lng), roles: new Map() };
        layers.airports.set(c.ap.code, entry);
      }
      entry.roles.set(routeKey, role);
      const roleLines = [...entry.roles.entries()]
        .map(([rk, rl]) => `${rl === "dep" ? "🛫 出发" : "🛬 到达"} · ${routeNameOf(rk)}`)
        .join("<br/>");
      entry.marker.bindPopup(`<b>${c.ap.name}（${c.ap.code}）</b><br/>${roleLines}`);
    };
    const pts: L.LatLng[] = [];
    for (const r of flightRoutes) {
      const from = canonOf(r.fromCity);
      const to = canonOf(r.toCity);
      if (!from || !to) continue; // 任一机场查不到坐标就不画这条线
      const line = L.polyline([LL(from.lat, from.lng), LL(to.lat, to.lng)], {
        color: "#7c3aed",
        weight: 3,
        opacity: 0.9,
        dashArray: "8 6",
      }).addTo(map);
      layers.lines.set(r.key, line);
      ensureAirport(from, "dep", r.key);
      ensureAirport(to, "arr", r.key);
      pts.push(LL(from.lat, from.lng), LL(to.lat, to.lng));
    }
    refreshLabelVisibility();
    // 未点选时航线首次就绪 → 适配全部航线全景（只做一次，不打扰后续点选/缩放）
    if (!routesFittedRef.current && pts.length > 1) {
      routesFittedRef.current = true;
      map.fitBounds(L.latLngBounds(pts).pad(0.25));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flightRoutes, mapReady]);

  // 当日路线层（2026-10-04 用户：行程页点某天卡片后顶栏地图只显示这一天）：
  // 站点 markers（景点按游览顺序编号）+ 按序连线；activeDayRoute 变化时重建
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const dl = dayLayersRef.current;
    dl.entries.forEach((e) => e.marker.remove());
    dl.entries.clear();
    if (dl.line) {
      dl.line.remove();
      dl.line = null;
    }
    const route = activeDayRoute;
    if (!route || !route.stops.length) return;
    const pts: L.LatLng[] = [];
    let n = 0;
    for (const s of route.stops) {
      const key = stickyItemKey(s.kind, route.city, s.name);
      if (dl.entries.has(key)) continue;
      const num = s.kind === "attraction" ? ++n : 0;
      const ll = LL(s.lat, s.lng);
      pts.push(ll);
      const marker = L.marker(ll, {
        icon: num > 0 ? numIcon(num, false) : iconFor(s.kind, false),
      })
        .bindPopup(`<b>${s.name}</b><br/>${KIND_EMOJI[s.kind]} ${route.city}`)
        .addTo(map);
      marker.bindTooltip(s.name, {
        permanent: true,
        direction: "top",
        offset: [0, -20],
        className: "sea-stickymap-label",
        opacity: 0,
      });
      dl.entries.set(key, { marker, kind: s.kind, num, name: s.name });
    }
    if (pts.length > 1) {
      dl.line = L.polyline(pts, { color: "#0f766e", weight: 3, opacity: 0.85 }).addTo(map);
    }
    refreshLabelVisibility();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDayRoute, mapReady]);

  // 高亮（2026-10-04 点选重构 v2：废弃滚动侦测；点选后其他的正常显示、不隐藏）
  // - 当日模式（activeDayRoute 非 null，行程页点某天卡片）：只显示当天的站点+连线，
  //   概览 markers 与航线层隐藏；被选中的站点跳动，其他正常显示
  // - 点选模式（itemMode，行动安排页点卡片）：全部显示，被选中的跳动
  //   （2026-10-04 用户：其他的简单显示在地图上，不隐藏不跳动）；航班卡选中时其航线全亮、其他航线变淡
  // - 概览：全部正常显示
  // - 城市级（activeCity，旧行为保留）：高亮该城市的点并飞过去
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const setVis = (m: L.Marker, v: boolean) => {
      const el = m.getElement();
      if (el) {
        el.style.transition = "opacity .3s";
        el.style.opacity = v ? "1" : "0";
        el.style.pointerEvents = v ? "auto" : "none";
      }
    };
    const pts: L.LatLng[] = [];
    const activeSet = itemMode ? new Set(activeSig!.split("|")) : null;
    const dayScope = activeDayRoute != null;
    const dl = dayLayersRef.current;
    const rl = routeLayersRef.current;

    if (dayScope) {
      // 当日模式：概览层与航线层全部隐藏，只显示当日站点+连线
      markersRef.current.forEach((m) => setVis(m, false));
      rl.lines.forEach((l) => l.setStyle({ opacity: 0 }));
      rl.airports.forEach((a) => setVis(a.marker, false));
      if (dl.line) dl.line.setStyle({ opacity: 0.85 });
      dl.entries.forEach((e, key) => {
        const sel = !!activeSet?.has(key);
        e.marker.setIcon(e.num > 0 ? numIcon(e.num, sel) : iconFor(e.kind, sel));
        setVis(e.marker, true);
        if (sel) {
          pts.push(e.marker.getLatLng());
          if (pts.length === 1) selKindRef.current = e.kind;
        }
      });
      // 2026-11-07 用户：手机上看地图，点卡片后缩得太近会丢掉当天其他地点。
      // 当日视角 = 当天本地点（景点/餐厅/酒店）全部同框；机场不算在内——
      // 机场常在几千公里外，纳入 fitBounds 会把地图拉到洲际尺度。
      // 2026-11-07 补洞：光看 kind 不够——D1 的“抵达樟宜机场”是从时间线来的，
      // kind 是 attraction 不是 airport，照样把当日视角拉到樟宜（约 20 公里外），
      // 市区那几个点全挤成一团。所以名字里带“机场”的也排除；但“机场路”除外——
      // “旧机场路熟食中心”是市里的正经吃饭地儿，不是机场，不能误伤。
      const isAirportStop = (kind: string, name: string) =>
        kind === "airport" || (/机场/.test(name) && !/机场路/.test(name));
      const local = [...dl.entries.values()].filter((e) => !isAirportStop(e.kind, e.name));
      const localPts = local.map((e) => e.marker.getLatLng());
      const dayZoom = () => {
        if (localPts.length <= 1) return 14;
        return Math.min(map.getBoundsZoom(L.latLngBounds(localPts).pad(0.3)), 15);
      };
      if (pts.length) {
        // 点了具体卡片：平移到该点并高亮，但 zoom 回到“当天全景”那一档，
        // 当天其他点仍在同一视野里，不再缩到 15/16 只剩一栋楼。
        if (pts.length === 1) {
          map.setView(pts[0], dayZoom(), { animate: true, duration: 0.8 });
        } else map.flyToBounds(L.latLngBounds(pts).pad(0.4), { duration: 0.8 });
      } else {
        // 刚切到当日（还没点具体卡）：看当日全景（本地点同框）
        if (localPts.length === 1) map.flyTo(localPts[0], 14, { duration: 0.8 });
        else if (localPts.length > 1) map.flyToBounds(L.latLngBounds(localPts).pad(0.3), { duration: 0.8 });
        else {
          // 当天全是机场（纯转场日）：退回全部点同框
          const all = [...dl.entries.values()].map((e) => e.marker.getLatLng());
          if (all.length === 1) map.flyTo(all[0], 14, { duration: 0.8 });
          else if (all.length > 1) map.flyToBounds(L.latLngBounds(all).pad(0.3), { duration: 0.8 });
        }
      }
      refreshLabelVisibility(); // 显隐变化后同步标签（当日模式隐藏了底图标记）
      return;
    }

    // 非当日模式：当日层隐藏
    dl.entries.forEach((e) => setVis(e.marker, false));
    if (dl.line) dl.line.setStyle({ opacity: 0 });

    // 概览 markers：点选模式下全部显示、被选中的跳动；城市模式按城市过滤
    markersRef.current.forEach((m, key) => {
      const it = itemByKeyRef.current.get(key);
      if (!it) return;
      let visible = true;
      let on = false;
      if (itemMode) {
        on = activeSet!.has(key);
        visible = true; // 2026-10-04 用户：其他的简单显示，不隐藏
      } else {
        const inActiveCity = !!activeCity && it.city === activeCity;
        // 2026-10-04 修：城市切换只过滤可见性，不触发脉冲高亮；脉冲只给点选的单项
        on = false;
        visible = !activeCity || inActiveCity;
      }
      m.setIcon(iconFor(it.kind, on, !!it.candidate && !on));
      setVis(m, visible);
      if (on) {
        pts.push(LL(it.lat, it.lng));
        if (pts.length === 1) selKindRef.current = it.kind; // 记录被选类型，用于决定缩放级别
      }
    });
    // 航线层：点选模式下选中航线全亮、其他变淡；机场标记全部显示、选中航线的跳动
    if (itemMode) {
      rl.airports.forEach((a) => {
        const show = [...a.roles.keys()].some((k) => activeSet!.has(k));
        a.marker.setIcon(iconFor("airport", show));
        setVis(a.marker, true);
        if (show) pts.push(a.latlng);
      });
      rl.lines.forEach((line, key) => {
        line.setStyle({ opacity: activeSet!.has(key) ? 0.9 : 0.2 });
      });
    } else {
      rl.airports.forEach((a) => {
        a.marker.setIcon(iconFor("airport", false));
        setVis(a.marker, true);
      });
      rl.lines.forEach((line) => line.setStyle({ opacity: 0.9 }));
    }
    if (itemMode) {
      if (!pts.length) {
        refreshLabelVisibility();
        return; // 选中的 key 对不上任何点时不动地图，避免乱飞
      }
      // 2026-10-04 用户最终要求：点卡的效果 = 像人手拖地图一样平滑挪到那家，
      // 不要闪、不要从高空缩放、不要 flyTo。
      // 行为：平滑 panTo 到那家（起点=当前位置，连贯）；zoom 用 setZoom 平滑到 14，
      // 不用 setView 的动画（长距离会触发先拉远再推进且实测会卡在高空不动）。
      // 2026-10-04 修：pan 和 zoom 串行（pan 完再 zoom），避免重叠动画打架导致飞错地方（如 Raffles 飞到柔佛）。
      if (!selectZoom) {
        // 直接按 activeItemKeys 查坐标，不依赖 pts 数组（pts 可能因时序为空）
        const keys = activeSig!.split("|");
        for (const k of keys) {
          const it = itemByKeyRef.current.get(k);
          if (it && typeof it.lat === "number" && typeof it.lng === "number") {
            const target = LL(it.lat, it.lng);
            const needZoom = map.getZoom() !== 14;
            // 先平滑挪过去
            map.panTo(target, { animate: true, duration: 1.0 });
            if (needZoom) {
              // pan 结束后（moveend）再平滑缩放到 14，串行不打架
              const onMoveEnd = () => {
                map.off("moveend", onMoveEnd);
                // 确认还在目标附近（用户没手动挪走）才 zoom
                if (map.getCenter().distanceTo(target) < 500) {
                  map.setZoom(14, { animate: true });
                }
              };
              map.on("moveend", onMoveEnd);
              // 兜底：2 秒后还没 moveend 也 zoom（防止事件丢）
              setTimeout(() => {
                map.off("moveend", onMoveEnd);
                if (map.getCenter().distanceTo(target) < 5000 && map.getZoom() !== 14) {
                  map.setZoom(14, { animate: true });
                }
              }, 2000);
            }
            break; // 只处理第一个选中的
          }
        }
        refreshLabelVisibility();
        refreshCandidateVisibility();
        return;
      }
      // 2026-10-04 用户：点选平移+缩放到位，用 setView 直接过渡，不要 flyTo 的先拉远再推进效果
      if (pts.length === 1) {
        const kind = selKindRef.current;
        const target = kind === "hotel" || kind === "restaurant" ? 16 : kind === "attraction" ? 15 : 14;
        const z = Math.max(map.getZoom(), target);
        map.setView(pts[0], z, { animate: true, duration: 0.8 });
      } else map.flyToBounds(L.latLngBounds(pts).pad(0.3), { duration: 0.8 });
      refreshLabelVisibility();
      refreshCandidateVisibility();
      return;
    }
    if (!activeCity) {
      refreshLabelVisibility();
      return; // 未点选且无城市：全部显示，不飞
    }
    // 2026-10-04 修：未点选单项时不飞——markers effect 已用 fitBounds+minZoom 14 定位好，
    // 此处再 flyTo 会覆盖掉（之前飞机场 zoom 11 是旧逻辑，已废弃）。
    refreshLabelVisibility();
  }, [activeCity, activeSig, itemMode, items, flightRoutes, activeDayRoute, mapReady, selectZoom]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const i of items) c[i.kind] = (c[i.kind] || 0) + 1;
    c.candidate = items.filter((i) => i.candidate).length;
    return c;
  }, [items]);
  // 标题副文案：点选模式下 📍 显示被选中的卡片名（activeLabel）；
  // 2026-10-04 修：点选时也不许把" N 个点"藏起来——用户会以为地图空了。计数一直显示。
  const dayScope = activeDayRoute != null;
  const titleSub = dayScope
    ? `${activeDayRoute!.stops.length}个站点`
    : `${items.length}个点${counts.candidate ? `（含${counts.candidate}个灰标候选）` : ""}${flightRoutes.length ? ` · ${flightRoutes.length}条航线` : ""}${counts.airport ? ` · ✈️${counts.airport}` : ""}`;

  // 标题栏"名称"开关（2026-10-04 用户：景点名称默认不显示，加开关控制）
  const labelToggle = (
    <label
      className="ml-2 flex items-center gap-1 text-xs font-normal text-gray-500 whitespace-nowrap cursor-pointer select-none"
      title="显示/隐藏景点名称标签"
    >
      <input
        type="checkbox"
        checked={showLabels}
        onChange={(e) => setShowLabels(e.target.checked)}
        className="accent-teal-700 w-3.5 h-3.5"
      />
      名称
    </label>
  );
  const titleInner = (
    <span className="truncate">
      {title}
      {activeLabel && (
        <span className="ml-2 text-xs font-normal text-teal-700">📍 {activeLabel}</span>
      )}
      <span className="ml-2 text-xs font-normal text-gray-400">{titleSub}</span>
    </span>
  );

  // items 为空但有航线/当日路线时地图仍要渲染；三者都空才返回 null
  if (!items.length && !flightRoutes.length && !(activeDayRoute && activeDayRoute.stops.length)) return null;

  return (
    <div
      ref={wrapRef}
      className={`${disableSticky ? "relative" : "sticky"} z-[6] -mx-4 px-4 bg-[#faf8f3]/95 backdrop-blur-sm border-b border-gray-200`}
      style={disableSticky ? undefined : { top: topPx }}
    >
      <style>{`@keyframes sea-pin-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.15)}}`}</style>
      {alwaysVisible ? (
        /* 常显模式：标题行不可点，无折叠按钮 */
        <div className="w-full flex items-center justify-between py-1.5 text-sm font-bold text-gray-900">
          {titleInner}
          {labelToggle}
        </div>
      ) : (
        <div className="w-full flex items-center justify-between py-1.5">
          <button
            onClick={toggle}
            className="flex-1 min-w-0 flex items-center justify-between text-sm font-bold text-gray-900 text-left"
            aria-expanded={!collapsed}
          >
            {titleInner}
            <span className="text-teal-700 whitespace-nowrap ml-2">{collapsed ? "▾ 展开" : "▴ 收起"}</span>
          </button>
          {labelToggle}
        </div>
      )}
      {/* 地图容器 className 保持静态，全屏/折叠高矮走 style（Leaflet touch 修复口径） */}
      <div
        ref={mapEl}
        className="rounded-lg overflow-hidden border border-gray-200 mb-2"
        style={{ display: collapsed ? "none" : "block", height: wide ? 480 : 180, width: "100%", zIndex: 0 }}
      />
    </div>
  );
}

/** 安全版：带错误边界，地图崩了只显示重试条，不拖白整页 */
export function SafeStickyMapBar(props: Parameters<typeof StickyMapBar>[0]) {
  return (
    <MapErrorBoundary title={props.title || "地图"}>
      <StickyMapBar {...props} />
    </MapErrorBoundary>
  );
}
