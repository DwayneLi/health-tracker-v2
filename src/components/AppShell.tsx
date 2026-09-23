"use client";

/**
 * 应用外壳
 *
 * 两个职责：
 *   1. 身份未就绪 / 校验失效时，用验证界面顶替业务内容（避免白屏或显示错人的数据）
 *   2. 用 key={当前角色} 让子树随角色切换重新挂载
 *      —— 各页面的 useEffect 会自动按新身份重新取数，无需改任何页面代码
 */

import { usePathname } from "next/navigation";
import { useUser } from "./UserProvider";
import UserGate from "./UserGate";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { ready, needAuth, current } = useUser();

  // 登录页自己就渲染验证界面，这里直接透传避免套两层
  if (pathname === "/login") {
    return <main className="flex-1">{children}</main>;
  }

  if (!ready) {
    return (
      <main className="flex flex-1 items-center justify-center py-24">
        <span className="text-sm text-gray-400">载入中…</span>
      </main>
    );
  }

  if (needAuth || !current) {
    return (
      <main className="flex-1">
        <UserGate hint="身份验证已失效，请重新输入密码" />
      </main>
    );
  }

  return (
    <main className="flex-1" key={current.user_id}>
      {children}
    </main>
  );
}
