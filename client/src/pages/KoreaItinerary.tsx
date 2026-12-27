import { ItineraryTab } from "./Home";
import { RestaurantCatalog, AttractionCatalog } from "../guide/GuideApp";

/**
 * 韩国行程页（/korea）：2026-12-26 计划变更后首尔住宿已取消、只转机——
 * 01-01 广州白天飞仁川（待选，推荐 CZ337 09:05→13:15）、同晚 20:00
 * AS120 仁川→西雅图（已出票，确认号 CNESXC）。原 12-30 MU853 西安→首尔
 * 与首尔 JW 万豪 2 晚全部作废（JW 已于 2026-12-26 晚取消、146k 积分退回、2 张 NUA 一并取消，记录已归档；MU853 仍待退改，见预订页待订区）。
 * 原首尔住宿期间的餐厅/景点/水原研究不再是现行计划，折叠留档、不默认展开，
 * 免得误读成「首尔还要住几天吃几家」。
 */
function SeoulTransitBanner() {
  return (
    <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 mb-6">
      <h1 className="text-lg font-bold text-gray-900 mb-1">
        ✈️ 首尔只转机 · 住宿已取消
      </h1>
      <div className="text-sm text-gray-700 space-y-1">
        <p>
          <b>2027-01-01</b> 广州白天飞仁川转机（待选，推荐 CZ337 南航
          09:05→13:15，2大1小总价 ¥5,181，2026-12-27 查），同晚 <b>20:00 AS120 仁川→西雅图</b>
          （已出票，确认号 CNESXC，2 大 1 小）。同日转机、不在首尔过夜。
        </p>
        <p>
          ⚠️ 原计划已作废：12-30 MU853 西安→首尔（已购 $607.10，待退改）、
          首尔 JW 万豪 2 晚已取消（2026-12-26 晚确认，146,000 积分退回、
          2 张 NUA 申请一并取消）。MU853 退改行动项在「预订」页待订区。
        </p>
        <p className="text-xs text-gray-500">
          广州 4 晚（12-28 威斯汀琶洲、12-29 长隆熊猫、12-30/31 海心沙英迪格，
          已选定待订）见「中国行程」广州段。
        </p>
      </div>
    </div>
  );
}

/** 原首尔住宿计划留档：默认折叠，明确作废，不再当现行推荐展示 */
function ArchivedSeoulPlan() {
  return (
    <details className="mb-6 bg-gray-50 border border-dashed border-gray-300 rounded-xl p-4">
      <summary className="cursor-pointer font-bold text-gray-600">
        🗄️ 原首尔住宿计划研究（已作废 · 留档，点开看）
      </summary>
      <p className="text-xs text-gray-500 mt-2 mb-4">
        以下餐厅/景点/水原一日游是原「首尔住 2 晚」计划的研究成果，住宿取消后
        不再执行；保留备查，将来真去首尔住再启用。
      </p>
      <section className="mb-6 opacity-70">
        <h2 className="text-lg font-bold text-gray-700 mb-1">
          🍽️ 首尔餐厅（原计划 · 已作废）
        </h2>
        <p className="text-xs text-gray-500 mb-3">
          6家小红书已实测：明洞饺子、土俗村参鸡汤、陈玉华一只鸡、神仙雪浓汤、王妃家烤肉、桥村炸鸡
        </p>
        <RestaurantCatalog scopeCities={["首尔"]} hideCityTabs bare />
      </section>
      <section className="mb-6 opacity-70">
        <h2 className="text-lg font-bold text-gray-700 mb-1">
          📍 首尔景点（原计划 · 已作废）
        </h2>
        <p className="text-xs text-gray-500 mb-3">
          23个已实测：景福宫、北村韩屋村、明洞、南山首尔塔、圣水洞、星空图书馆、广藏市场等
        </p>
        <AttractionCatalog scopeCities={["首尔"]} hideCityTabs />
      </section>
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 opacity-70">
        <h3 className="font-bold text-gray-700 mb-1">
          🏯 水原一日游（原计划备选 · 已作废）
        </h3>
        <p className="text-sm text-gray-600">
          原计划首尔唯一整天（12-31）二选一：首尔站 KTX/SRT 约 30 分钟到水原，
          水原华城→华城行宫→八达门市场→通鸡街，当日往返。住宿取消后不再执行。
        </p>
      </div>
    </details>
  );
}

export default function KoreaItinerary() {
  return (
    <div className="max-w-5xl xl:max-w-7xl mx-auto px-4 pb-8">
      <SeoulTransitBanner />
      {/* 若将来规划里重新给首尔排天数，逐日卡照常出现；当前 0 天只显示转机口径 */}
      <ItineraryTab koreaOnly />
      <ArchivedSeoulPlan />
    </div>
  );
}
