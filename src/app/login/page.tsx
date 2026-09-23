"use client";

/**
 * 登录页
 *
 * 中间件在未携带凭据时会把页面访问重定向到这里。
 * 真正的交互（选择成员 + 输密码）由 UserGate 实现，
 * 与「已登录但凭据失效」时 AppShell 显示的界面共用同一组件。
 */

import UserGate from "@/components/UserGate";

export default function LoginPage() {
  return <UserGate />;
}
