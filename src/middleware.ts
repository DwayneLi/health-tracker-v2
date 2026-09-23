/**
 * 外网访问认证中间件
 *
 * 本地 localhost / 内网 / Tailscale 直接放行（视为 admin）。
 * 外网访问需要认证，支持四种入口（见 src/lib/auth.ts）：
 *   URL query _token → 请求头 x-auth-token → Cookie ht_token → Basic Auth
 *
 * 未通过的浏览器页面跳转 /login，API 返回 401。
 * 认证通过后把用户名写入 x-auth-user 请求头，API 层据此路由到对应用户的数据文件。
 *
 * 在 .env.local 中设置 APP_AUTH=用户1:密码1,用户2:密码2 来启用。
 */

import { NextRequest, NextResponse } from "next/server";
import { parseAccounts, decodeCredential, matchAccount, TOKEN_COOKIE } from "@/lib/auth";

function isInternal(host: string): boolean {
  return (
    host.startsWith("localhost") ||
    host.startsWith("127.") ||
    host.startsWith("192.168.") ||
    host.startsWith("10.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith("100.") // Tailscale 虚拟网络
  );
}

function withUser(req: NextRequest, user: string): NextResponse {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-auth-user", user);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

function deny(req: NextRequest, reason: string): NextResponse {
  const isApi = req.nextUrl.pathname.startsWith("/api/");
  if (!isApi) {
    const url = new URL("/login", req.url);
    const res = NextResponse.redirect(url);
    res.headers.set("X-Auth-Debug", reason);
    return res;
  }
  return new NextResponse("Unauthorized", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Health Tracker"',
      "X-Auth-Debug": reason,
    },
  });
}

/** 依次尝试四种凭据入口 */
function resolveUser(req: NextRequest, accounts: Record<string, string>): string | null {
  // 1. URL query（Apple Health 快捷指令）
  const q = req.nextUrl.searchParams.get("_token");
  if (q) {
    const u = matchAccount(decodeCredential(q), accounts);
    if (u) return u;
  }

  // 2. 自定义请求头
  const h = req.headers.get("x-auth-token");
  if (h) {
    const u = matchAccount(decodeCredential(h), accounts);
    if (u) return u;
  }

  // 3. Cookie（网页登录后保持登录状态）
  const c = req.cookies.get(TOKEN_COOKIE)?.value;
  if (c) {
    const u = matchAccount(decodeCredential(c), accounts);
    if (u) return u;
  }

  // 4. Basic Auth（本地 / 内网服务器兼容）
  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Basic ")) {
    const u = matchAccount(decodeCredential(authHeader.slice(6)), accounts);
    if (u) return u;
  }

  return null;
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // 登录页与登录接口放行
  if (pathname === "/login" || pathname === "/api/login") {
    return NextResponse.next();
  }

  const accounts = parseAccounts(process.env.APP_AUTH);
  if (Object.keys(accounts).length === 0) {
    return withUser(req, "admin");
  }

  const host = req.headers.get("host") || "";
  if (isInternal(host)) {
    return withUser(req, "admin");
  }

  const user = resolveUser(req, accounts);
  if (!user) {
    return deny(req, "no-valid-credential");
  }
  return withUser(req, user);
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
