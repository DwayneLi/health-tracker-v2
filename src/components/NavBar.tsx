"use client";

import { usePathname } from "next/navigation";
import { useUser } from "./UserProvider";
import RoleSwitcher from "./RoleSwitcher";

const TABS = [
  { href: "/", label: "首页", icon: "📊" },
  { href: "/body", label: "体重", icon: "⚖️" },
  { href: "/diet", label: "饮食", icon: "🍽️" },
  { href: "/training", label: "训练", icon: "🏋️" },
  { href: "/sleep", label: "睡眠", icon: "😴" },
  { href: "/activity", label: "活动", icon: "🔥" },
  { href: "/trend", label: "趋势", icon: "📈" },
  { href: "/settings", label: "设置", icon: "⚙️" },
];

export default function NavBar() {
  const pathname = usePathname();
  const { ready, needAuth, current } = useUser();

  // 登录页、以及身份未就绪 / 已失效时不显示导航
  if (pathname === "/login") return null;
  if (!ready || needAuth || !current) return null;

  return (
    <nav className="bg-white shadow-sm border-b sticky top-0 z-10">
      <div className="max-w-6xl mx-auto px-2 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          {/* 左上角：当前成员切换器 + 标题 */}
          <div className="flex shrink-0 items-center gap-2">
            <RoleSwitcher />
            <h1 className="hidden whitespace-nowrap text-base font-bold md:block">
              📊 健康追踪
            </h1>
          </div>

          {/* 标签页：横向滚动只作用在自己身上，避免裁掉角色下拉菜单 */}
          <div className="flex min-w-0 gap-0 overflow-x-auto sm:gap-1">
            {TABS.map((tab) => {
              const isActive =
                tab.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(tab.href);
              return (
                <a
                  key={tab.href}
                  href={tab.href}
                  className={`whitespace-nowrap border-b-2 px-2 py-3 text-xs font-medium transition-colors sm:px-3 sm:text-sm ${
                    isActive
                      ? "border-blue-500 text-blue-600"
                      : "border-transparent text-gray-400 hover:border-gray-300 hover:text-gray-600"
                  }`}
                >
                  <span className="sm:hidden">{tab.icon}</span>
                  <span className="hidden sm:inline">
                    {tab.icon} {tab.label}
                  </span>
                </a>
              );
            })}
          </div>
        </div>
      </div>
    </nav>
  );
}
