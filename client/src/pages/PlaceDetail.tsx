/**
 * 独立地点详情页（对标意大利站 /attraction/:id）。
 * 三个路由共用：/attraction/:slug /restaurant/:slug /hotel/:slug
 */
import { useParams, Link, useNavigate } from "react-router-dom";
import { useLayoutEffect, type ReactNode } from "react";
import type { Item } from "@/guide/data";
import { getPlaceGallery } from "@/guide/placeGalleries";
import { getPlaceImage } from "@/guide/placeMedia";
import { attractionGuides } from "@/guide/attractionGuides";
import {
  findPlace,
  KIND_ZH,
  placeMapsUrl,
  placeOfficialUrl,
  restaurantCuisine,
  type PlaceKind,
} from "@/guide/placeDetail";
import { placesForCity } from "@/data/placeCoords";
import { CITY_ID_BY_ZH } from "@/data/cityCoords";
import {
  FactsPanel,
  AvoidPanel,
  XhsReviewPanel,
  OtaReviewPanel,
  SecondarySourcesPanel,
  EvidenceLedgerPanel,
  PreTripChecklistPanel,
  PhotoSpotsPanel,
  AvailabilityInfoPanel,
  type DetailKind,
} from "@/components/PlaceDetailPanels";

function NotFound({ kind }: { kind: PlaceKind }) {
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="text-center">
        <h2 className="text-2xl font-bold mb-2">未找到该{KIND_ZH[kind]}</h2>
        <p className="text-gray-500 mb-6">链接可能已过期，或该地点已从行程中移除。</p>
        <Link to="/" className="text-teal-700 font-medium underline">
          返回首页
        </Link>
      </div>
    </div>
  );
}

function Section({
  title,
  children,
  compact,
}: {
  title: string;
  children: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <section className={compact ? "mb-5" : "mb-8"}>
      <h2 className={`font-bold text-teal-900 ${compact ? "text-base mb-2" : "text-xl mb-3"}`}>{title}</h2>
      <div className={`bg-white rounded-xl border border-gray-200 ${compact ? "p-3.5" : "p-5"}`}>
        {children}
      </div>
    </section>
  );
}


/** 详情主体（照片/介绍/实用信息/小红书口碑/多平台评分/亮点口碑/避雷/位置/证据账本）。
 * 独立详情页与价格追踪卡片内展开共用同一份实现，保证两处信息完全一致
 * （2026-10-17 用户明确：价格追踪里点「详情」要看到与行程详情一模一样的
 * 完整内容含图片，不要精简版）。hotelPriceSlot 由调用方注入实时房价区块。 */
export function PlaceDetailSections({
  kind,
  item,
  compact,
  hotelPriceSlot,
}: {
  kind: PlaceKind;
  item: Item;
  compact?: boolean;
  hotelPriceSlot?: ReactNode;
}) {
  const kindZh = KIND_ZH[kind];
  /* 图库为空回退 placeMedia 单图（2026-12-26 广州段：图只在 placeMedia、图库无广州条目） */
  const galleryPhotos = getPlaceGallery(kindZh, item);
  const fallbackImg = galleryPhotos.length ? undefined : getPlaceImage(kindZh, item);
  const photos = fallbackImg ? [{ src: fallbackImg, title: item.name }] : galleryPhotos;
  const guide = kind === "attraction" ? attractionGuides[item.city]?.[item.name] : undefined;
  const cityId = CITY_ID_BY_ZH[item.city] || "";
  const { hotels, restaurants } = placesForCity(cityId);
  const coordList = kind === "hotel" ? hotels : kind === "restaurant" ? restaurants : [];
  const coord = coordList.find((p) => p.name === item.name || item.name.includes(p.name) || p.name.includes(item.name));
  const detailKind: DetailKind = kindZh;
  // 餐厅详情第一行亮菜系（2026-11-22 用户要求）：推导自文案/证据，找不到标「菜系待核验」
  const cuisine = kind === "restaurant" ? restaurantCuisine(item) : null;
  // 链接（2026-11-22 追加 2）：谷歌地图按名+城生成人人有；官网只认已核实的
  const officialUrl = placeOfficialUrl(item);
  return (
    <>
        {/* 菜系（餐厅详情第一行） */}
        {cuisine && (
          <p className="text-base font-bold text-orange-800 mb-3">🍽️ 菜系：{cuisine}</p>
        )}
        {/* 地图与官网：地图人人有；官网没有已核实地址时如实标待核验，不猜 URL */}
        <div className="flex items-center gap-3 flex-wrap mb-3">
          <a
            href={placeMapsUrl(item)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm font-medium text-teal-700 underline"
          >
            🗺️ 谷歌地图 ↗
          </a>
          {officialUrl ? (
            <a
              href={officialUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm font-medium text-teal-700 underline"
            >
              🌐 官网 ↗
            </a>
          ) : (
            <span className="text-sm text-gray-400">🌐 官网待核验</span>
          )}
        </div>
        {/* 照片（置顶：先看图，再看文字） */}
        {photos.length > (compact ? 0 : 1) && (
          <Section title={`📸 照片（${photos.length}）`} compact={compact}>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {(compact ? photos : photos.slice(1, 7)).map((p, i) => (
                <img
                  key={i}
                  src={p.src}
                  alt={`${item.name} ${i + 1}`}
                  className="w-full h-36 object-cover rounded-lg"
                  loading="lazy"
                />
              ))}
            </div>
          </Section>
        )}

        {/* 总评 / 详情 */}
        <Section compact={compact} title={guide ? "💡 一句话点评" : "📝 介绍"}>
          {guide ? (
            <p className="text-gray-800 leading-relaxed">{guide.verdict}</p>
          ) : (
            <p className="text-gray-800 leading-relaxed">{item.detail}</p>
          )}
          {item.source && (
            <p className="text-xs text-gray-400 mt-3">{item.source}</p>
          )}
        </Section>

        {/* 实用信息 */}
        <FactsPanel item={item} kind={detailKind} />

        {/* 小红书口碑 */}
        <XhsReviewPanel item={item} />

        {/* 多平台评分（目前仅曼谷有 OTA 研究数据） */}
        <OtaReviewPanel item={item} />

        {/* 空位余票（餐厅/景点；有研究数据时才显示） */}
        {(kind === "restaurant" || kind === "attraction") && (
          <AvailabilityInfoPanel
            name={item.name}
            kind={kind === "restaurant" ? "餐厅" : "景点"}
          />
        )}

        {/* 景点：亮点 */}
        {guide && guide.highlights.length > 0 && (
          <Section compact={compact} title="✨ 必看亮点">
            <ul className="space-y-4">
              {guide.highlights.map((h, i) => (
                <li key={i}>
                  <p className="font-bold text-gray-900">{h.name}</p>
                  <p className="text-sm text-gray-700 leading-relaxed mt-1">
                    {h.description}
                  </p>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {/* 景点：历史 */}
        {guide && guide.history && (
          <Section compact={compact} title="📜 历史人文">
            {guide.history.split("\n\n").map((para, i) => (
              <p key={i} className="text-sm text-gray-700 leading-relaxed mb-3 last:mb-0">
                {para}
              </p>
            ))}
          </Section>
        )}

        {/* 景点：游览建议 */}
        {guide && (
          <Section compact={compact} title="🧭 游览建议">
            <div className="space-y-2 text-sm">
              <p>
                <span className="font-bold">建议时长：</span>
                {guide.visit.duration}
              </p>
              <p>
                <span className="font-bold">最佳时间：</span>
                {guide.visit.bestTime}
              </p>
              {guide.visit.tips.length > 0 && (
                <ul className="list-disc list-inside space-y-1 mt-2 text-gray-700">
                  {guide.visit.tips.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              )}
            </div>
          </Section>
        )}

        {/* 景点：最佳机位 */}
        {kind === "attraction" && <PhotoSpotsPanel item={item} />}

        {/* 餐厅：米其林完整说明 */}
        {kind === "restaurant" && item.michelin && (
          <Section compact={compact} title="⭐ 米其林指南">
            <p className="text-sm text-gray-700 leading-relaxed">
              {item.michelin}
            </p>
          </Section>
        )}

        {/* 酒店：实时房价。独立页只留入口；内嵌展开由调用方注入实时房价 */}
        {kind === "hotel" &&
          (hotelPriceSlot ? (
            <Section compact={compact} title="📋 实时房价">
              {hotelPriceSlot}
            </Section>
          ) : (
            <Section compact={compact} title="📋 实时房价与预订">
              <Link
                to="/bookings"
                className="inline-block text-sm font-medium text-teal-700 border border-teal-600 rounded-full px-4 py-2 hover:bg-teal-700 hover:text-white transition-colors"
              >
                去预订页看按行程日期的实时房价 →
              </Link>
            </Section>
          ))}

        {/* 酒店：口碑 */}
        {kind === "hotel" && item.hotelHighlight && (
          <Section compact={compact} title="✨ 亮点">
            <p className="text-sm text-gray-700 leading-relaxed">
              {item.hotelHighlight}
            </p>
          </Section>
        )}

        {/* 酒店：口碑 */}
        {kind === "hotel" && item.hotelAcclaim && (
          <Section compact={compact} title="🏆 公认口碑">
            <p className="text-sm text-gray-700 leading-relaxed">
              {item.hotelAcclaim}
            </p>
          </Section>
        )}

        {/* 餐厅/酒店：推荐理由 */}
        {item.best && (
          <Section compact={compact} title="💡 推荐理由">
            <p className="text-sm text-gray-700 leading-relaxed">{item.best}</p>
          </Section>
        )}

        {/* 避雷与取舍 */}
        <AvoidPanel item={item} kind={detailKind} />

        {/* 出发前确认清单 */}
        <PreTripChecklistPanel kind={detailKind} />

        {/* 位置 */}
        {coord && (
          <Section compact={compact} title="📍 位置">
            <p className="text-sm text-gray-700">
              {coord.note ? `${coord.note} · ` : ""}
              坐标 {coord.lat.toFixed(5)}, {coord.lng.toFixed(5)}
              <span className="text-gray-400">
                {" "}
               （{coord.precision === "exact" ? "精确到店面" : coord.precision === "building" ? "同建筑内" : coord.precision === "street" ? "街道级" : coord.precision === "area" ? "区域级" : "连锁代表店"}）
              </span>
            </p>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${coord.lat},${coord.lng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-block mt-2 text-sm font-medium text-teal-700 underline"
            >
              在 Google 地图打开 →
            </a>
          </Section>
        )}

        {/* 其他交叉核验入口 */}
        <SecondarySourcesPanel item={item} />

        {/* 小红书原帖与核验记录 */}
        <EvidenceLedgerPanel item={item} kind={kindZh} />
        {/* 官方链接（Item 自带或已核实映射；没有不显示，顶部链接行已标待核验） */}
        {officialUrl && (
          <div className="mb-8">
            <a
              href={officialUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm font-medium text-teal-700 underline"
            >
              官方页面 ↗
            </a>
            {item.officialCheck && (
              <p className="text-xs text-gray-400 mt-1">{item.officialCheck}</p>
            )}
          </div>
        )}
    </>
  );
}

export default function PlaceDetailPage({ kind }: { kind: PlaceKind }) {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const item = slug ? findPlace(kind, slug) : undefined;
  const kindZh = KIND_ZH[kind];

  // 切到详情页时在绘制前就回到顶部：之前用 useEffect，页面会先按行程页
  // 留下的滚动位置画一帧再跳顶，用户看到的就是“闪一下”。
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [slug]);

  /* 2026-10-03 用户：详情页要能跳回原始位置（行动安排） */

  if (!item) return <NotFound kind={kind} />;

  /* 图库为空回退 placeMedia 单图（2026-12-26 广州段：图只在 placeMedia、图库无广州条目） */
  const galleryPhotos = getPlaceGallery(kindZh, item);
  const fallbackImg = galleryPhotos.length ? undefined : getPlaceImage(kindZh, item);
  const photos = fallbackImg ? [{ src: fallbackImg, title: item.name }] : galleryPhotos;
  const hero = photos[0];
  const guide = kind === "attraction" ? attractionGuides[item.city]?.[item.name] : undefined;

  // 坐标（4 个云端城市有核验坐标）
  const cityId = CITY_ID_BY_ZH[item.city] || "";
  const { hotels, restaurants } = placesForCity(cityId);
  const coordList = kind === "hotel" ? hotels : kind === "restaurant" ? restaurants : [];
  const coord = coordList.find((p) => p.name === item.name || item.name.includes(p.name) || p.name.includes(item.name));
  const detailKind: DetailKind = kindZh;

  return (
    <div className="bg-[#f7f4ee] min-h-screen page-fade-in">
      {/* Hero */}
      <div className="relative h-[42vh] min-h-[300px] overflow-hidden bg-teal-900">
        {hero ? (
          <img
            src={hero.src}
            alt={item.name}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full grid place-items-center text-white/40 text-6xl">
            {kind === "attraction" ? "🏛️" : kind === "restaurant" ? "🍽️" : "🏨"}
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
        <div className="absolute inset-0 flex flex-col justify-end">
          <div className="max-w-4xl mx-auto px-4 pb-8 w-full">
            {/* 2026-10-03 用户：详情页返回要回到原始位置（行动安排），不是首页 */}
            <button
              onClick={() => navigate(-1)}
              className="inline-flex items-center gap-1 text-white/90 hover:text-white text-sm mb-3"
            >
              ← 返回
            </button>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-bold text-white bg-white/20 backdrop-blur-sm rounded-full px-2.5 py-1">
                {kindZh}
              </span>
              <span className="text-xs font-bold text-white bg-white/20 backdrop-blur-sm rounded-full px-2.5 py-1">
                📍 {item.city}
              </span>
              {item.michelin && (
                <span className="text-xs font-bold text-white bg-red-600/80 backdrop-blur-sm rounded-full px-2.5 py-1">
                  ⭐ {item.michelin.split("（")[0]}
                </span>
              )}
            </div>
            <h1 className="text-3xl md:text-4xl font-bold text-white drop-shadow-lg">
              {item.name}
            </h1>
            {/* 菜系（餐厅详情第一行，名字下方直接亮出） */}
            {kind === "restaurant" && (
              <p className="text-white text-base font-bold mt-2">
                🍽️ {restaurantCuisine(item)}
              </p>
            )}
            {item.meta && (
              <p className="text-white/80 text-sm mt-2">{item.meta}</p>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-8">
        <PlaceDetailSections kind={kind} item={item} />

        <div className="flex gap-4 mb-8">
          <Link
            to="/"
            className="text-sm font-medium text-teal-700 underline"
          >
            ← 返回行程总览
          </Link>
          {kind === "hotel" && (
            <Link
              to="/bookings?menu=hotels"
              className="text-sm font-medium text-teal-700 underline"
            >
              看全部酒店 →
            </Link>
          )}
          {kind === "restaurant" && (
            <Link
              to="/bookings?menu=restaurants"
              className="text-sm font-medium text-teal-700 underline"
            >
              看全部餐厅 →
            </Link>
          )}
          {kind === "attraction" && (
            <Link
              to="/attractions"
              className="text-sm font-medium text-teal-700 underline"
            >
              看全部景点 →
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

// 三个路由的薄包装（对标意大利站 AttractionDetail / HotelDetail / RestaurantDetail）
export function AttractionDetailPage() {
  return <PlaceDetailPage kind="attraction" />;
}
export function RestaurantDetailPage() {
  return <PlaceDetailPage kind="restaurant" />;
}
export function HotelDetailPage() {
  return <PlaceDetailPage kind="hotel" />;
}
