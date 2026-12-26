import { BrowserRouter, Routes, Route, Link, NavLink, Navigate, useLocation } from "react-router-dom";
import { Component, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import Home from "@/pages/Home";
import DayDetail from "@/pages/DayDetail";
import Login from "@/pages/Login";
import Placeholder from "@/pages/Placeholder";
import GuidePage from "@/pages/GuidePage";
import Planner from "@/pages/Planner";
import KoreaItinerary from "@/pages/KoreaItinerary";
import ChinaItinerary from "@/pages/ChinaItinerary";
import NotFound from "@/pages/NotFound";
import { RecordsProvider } from "@/pages/records/shared";
import { usePlanItinerary, SEA_CITY_ZH, KOREA_CITY_ZH } from "@/guide/plannerSchedule";
import { toISODate } from "@/components/ItineraryDayCard";
import NotesPage from "@/pages/records/NotesPage";
import BookingsPage from "@/pages/records/BookingsPage";
import ExpensesPage from "@/pages/records/ExpensesPage";
import FloatingActions from "@/components/FloatingActions";
import { loadDatasets, useDatasetsVersion } from "@/lib/datasets";
import {
  AttractionDetailPage,
  RestaurantDetailPage,
  HotelDetailPage,
} from "@/pages/PlaceDetail";

/* 2026-12-27 四步流程基石（用户亲述+Gemini/Claude review）：导航按
   ①研究→②规划→③预订→④当日行程 顺序排，工具区以分隔线隔开；
   行程实例（东南亚/韩国/中国）是第④步的产出，不再排最前。 */
const NAV = [
  { to: "/travel-research", label: "① 旅行研究" },
  { to: "/planner", label: "② 行程规划" },
  { to: "/bookings", label: "③ 预订" },
  { to: "/", label: "④ 东南亚行程" },
  { to: "/korea", label: "④ 韩国行程" },
  { to: "/china", label: "④ 中国行程" },
  { to: "/practical", label: "实用信息", tool: true },
  { to: "/expenses", label: "记账", tool: true },
  { to: "/notes", label: "笔记", tool: true },
  { to: "/research", label: "研究状态", tool: true },
];

function Header() {
  const { isAuthenticated, user, logout } = useAuth();
  const [confirmLogout, setConfirmLogout] = useState(false);
  return (
    <header className="sticky top-0 z-10 bg-[#f7f4ee]/90 backdrop-blur border-b border-gray-200">
      <div className="max-w-5xl xl:max-w-7xl mx-auto px-4">
        <div className="flex items-center justify-between py-3">
          <Link to="/" className="flex items-center gap-2">
            <img
              src={`${import.meta.env.BASE_URL}images/logo.svg`}
              alt="Logo"
              className="w-7 h-7"
            />
            <span className="font-bold text-teal-900">东南亚旅行指南</span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            {isAuthenticated ? (
              <>
                <span className="text-gray-500 truncate max-w-32">
                  {user?.email}
                </span>
                {confirmLogout ? (
                  <>
                    <span className="text-xs text-gray-500 whitespace-nowrap">
                      确定退出？
                    </span>
                    <button
                      onClick={() => {
                        setConfirmLogout(false);
                        void logout();
                      }}
                      className="text-red-600 hover:text-red-800 font-medium"
                    >
                      确认退出
                    </button>
                    <button
                      onClick={() => setConfirmLogout(false)}
                      className="text-gray-500 hover:text-teal-800"
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setConfirmLogout(true)}
                    className="text-gray-500 hover:text-teal-800"
                  >
                    退出
                  </button>
                )}
              </>
            ) : (
              <Link
                to="/login"
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-sm font-medium hover:bg-teal-800"
              >
                登录
              </Link>
            )}
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto pb-2 -mx-1 px-1">
          {NAV.map((item, i) => (
            <span key={item.to} className="flex items-center gap-1">
              {item.tool && !NAV[i - 1]?.tool && (
                <span aria-hidden="true" className="mx-1 h-4 w-px bg-gray-300" />
              )}
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                `px-3 py-1.5 rounded-lg text-sm whitespace-nowrap ${
                  isActive
                    ? "bg-teal-700 text-white font-medium"
                    : "text-gray-600 hover:bg-gray-200/60"
                }`
              }
            >
              {item.label}
            </NavLink>
            </span>
          ))}
        </nav>
      </div>
    </header>
  );
}

/* 崩溃兜底（2026-10-13 白屏事故后加）：任何页面渲染/初始化抛错时显示错误信息和
   刷新入口，而不是整页白屏让用户无路可走。用当前路径做 key：导航到别的页面自动恢复。 */
class RouteErrorBoundary extends Component<
  { routeKey: string; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }
  componentDidUpdate(prev: { routeKey: string }): void {
    if (prev.routeKey !== this.props.routeKey && this.state.error) {
      this.setState({ error: null });
    }
  }
  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="max-w-xl mx-auto px-4 py-16 text-center">
          <p className="text-lg font-bold text-red-800">这一页出了点问题，没能打开</p>
          <p className="text-sm text-gray-500 mt-2 break-all">
            {this.state.error.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 rounded-[10px] bg-[#134e4a] text-white px-5 py-2.5 text-sm font-bold"
          >
            点这里刷新重试
          </button>
          <p className="text-xs text-gray-400 mt-3">
            如果刷新后还是这样，把这页截图发我，我来修。
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppRoutes() {
  const location = useLocation();
  return (
    <RouteErrorBoundary routeKey={location.pathname}>
      <Routes>
        <Route path="/" element={<RecordsProvider><Home /></RecordsProvider>} />
            <Route path="/korea" element={<RecordsProvider><KoreaItinerary /></RecordsProvider>} />
            <Route path="/china" element={<RecordsProvider><ChinaItinerary /></RecordsProvider>} />
            <Route path="/day/:n" element={<RecordsProvider><DayDetail /></RecordsProvider>} />
            <Route path="/attraction/:slug" element={<AttractionDetailPage />} />
            <Route path="/restaurant/:slug" element={<RestaurantDetailPage />} />
            <Route path="/hotel/:slug" element={<HotelDetailPage />} />
            <Route path="/login" element={<Login />} />
            <Route path="/planner" element={<Planner />} />
            {/* 酒店/餐厅/航班/交通已并入 /bookings 二级菜单；地图已并入 /planner 子视图；旧链接跳转到对应位置 */}
            <Route path="/hotels" element={<Navigate to="/bookings?menu=hotels" replace />} />
            <Route path="/restaurants" element={<Navigate to="/bookings?menu=restaurants" replace />} />
            <Route path="/attractions" element={<Navigate to="/travel-research" replace />} />
            <Route path="/travel-research" element={<GuidePage tab="旅行研究" />} />
            <Route path="/practical" element={<GuidePage tab="实用信息" />} />
            <Route path="/flights" element={<Navigate to="/bookings?menu=flights" replace />} />
            <Route path="/transport" element={<Navigate to="/practical?mode=交通" replace />} />
            <Route path="/map" element={<Navigate to="/planner?view=map" replace />} />
            <Route path="/research" element={<GuidePage tab="信息来源搜索状态" />} />
            <Route path="/guide" element={<Navigate to="/" replace />} />
            <Route
              path="/notes"
              element={
                <RecordsProvider>
                  <NotesPage />
                </RecordsProvider>
              }
            />
            <Route
              path="/packing"
              element={<Navigate to="/practical" replace />}
            />
            <Route
              path="/bookings"
              element={
                <RecordsProvider>
                  <BookingsPage />
                </RecordsProvider>
              }
            />
            <Route
              path="/expenses"
              element={
                <RecordsProvider>
                  <ExpensesPage />
                </RecordsProvider>
              }
            />
            <Route path="*" element={<NotFound />} />
      </Routes>
    </RouteErrorBoundary>
  );
}

function AppRouter() {
  /* 查询数据集（航班库/酒店价/餐厅政策）从 Supabase 拉取并灌入各数据模块；
     到达后版本号自增，全站重渲染一次，界面即反映 DB 数据（2026-10-13 用户铁律） */
  useDatasetsVersion();
  useEffect(() => {
    void loadDatasets();
  }, []);
  // basename="/sea-travel-guide" because the site is served from the GitHub Pages project subpath
  return (
    <BrowserRouter basename="/sea-travel-guide">
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1">
          <AppRoutes />
        </main>
        <SiteFooter />
        {/* 右下角三按钮（2026-10-25 用户要求三站统一）：登录 / 强制刷新 / 分享链接 */}
        <FloatingActions />
      </div>
    </BrowserRouter>
  );
}

function SiteFooter() {
  const plan = usePlanItinerary();
  const { pathname } = useLocation();
  // 云端规划未决且只有静态回退时，天数/日期是旧静态口径，会先闪错数再跳变；
  // 未决期间只显示加载中，不把静态数字冒充已保存行程（与 Home/DayDetail 同口径）。
  const planLoadingUnresolved = plan.loading && plan.source !== "cloud";
  // 2026-11-21 登录后真机审计：页头「东南亚 14 天」与页脚「东南亚 17 天」口径不一致——
  // 17 天是全 plan 天数（14 天东南亚 + 3 天首尔），14 天只是东南亚 tab 的天数，
  // 页脚却把全程标成「东南亚」。页脚按当前路由取对应口径，与页头同算法
  // （SEA_CITY_ZH / KOREA_CITY_ZH 过滤），两边永远一致；对应口径取不到时
  // （如静态回退下 /korea 无首尔天）回退到全 plan 口径。
  const isKorea = pathname.startsWith("/korea");
  const scope = isKorea ? KOREA_CITY_ZH : SEA_CITY_ZH;
  const scopeDays = plan.days.filter((d) => scope.has(d.city_zh));
  const scopeRange = (() => {
    if (!scopeDays.length) return null;
    const isos = scopeDays.map((d) => toISODate(d.date)).filter((x): x is string => !!x);
    if (isos.length !== scopeDays.length) return null;
    return `${isos[0]} ～ ${isos[isos.length - 1]}`;
  })();
  return (
    <footer className="border-t border-gray-200 py-6 text-center text-xs text-gray-400">
      {planLoadingUnresolved
        ? "东南亚旅行指南 · 行程加载中…"
        : scopeRange
          ? `${isKorea ? "韩国" : "东南亚"} ${scopeDays.length} 天旅行指南 · ${scopeRange}`
          : `东南亚 ${plan.totalDays} 天旅行指南 · ${plan.dateRangeLong}`}
    </footer>
  );
}

export default function App() {
  return <AppRouter />;
}
