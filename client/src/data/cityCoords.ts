/** 城市坐标与中文名→id：单一来源 = guide/tripRegistry CITY_REGISTRY
 *  （2026-12-26 架构改造，此前本文件与 StickyMapBar zhToId 各维护一份、
 *  广州漏加时地图整块静默消失）。新增城市只改注册表，这里自动跟上。
 *  坐标口径注记（随注册表迁移保留）：首尔市中心行政坐标 Nominatim 核验
 *  （2026-09-29）；西雅图用市中心坐标非 SEA 机场（2026-10-14 订正，
 *  机场坐标只留 airportCoords）；广州为市中心 WGS84 近似（2026-12-26）。 */
import { CITY_COORDS_BY_ID, CITY_ID_BY_ZH as REGISTRY_CITY_ID_BY_ZH } from "@/guide/tripRegistry";

/** 城市 id → 市中心坐标 WGS84，行程详情小地图与顶级地图页共用 */
export const CITY_COORDS: Record<string, [number, number]> = CITY_COORDS_BY_ID;

/** 中文城市名 → 城市 id（与 itinerary.json / cities.json 一致） */
export const CITY_ID_BY_ZH: Record<string, string> = REGISTRY_CITY_ID_BY_ZH;
