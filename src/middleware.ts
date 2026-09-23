/**
 * 认证中间件
 *
 * 职责只有一件事：解析凭据并透传给后续处理。
 * 密码校验不在这里做（middleware 跑在 Edge Runtime，每个请求查库成本高），
 * 而是交给 API 层的 requireUser()，见 src/lib/auth-server.ts。
 *
 * 凭据来源（按优先级）：
 *   1. URL query  ?_token=<base64(user:pass)>   —— iPhone 快捷指令
 *   2. 请求头     x-auth-token: <base64>        —— 自定义客户端
 *   3. Cookie     ht_token=<base64>             —— 浏览器，会话级（关标签页即失效）
 *   4. Basic Auth                               —— 本地 / 内网兼容
 *
 * 账号来源已从环境变量 APP_AUTH 改为数据库 app_users 表，
 * 管理员可在设置页随时增删成员、修改密码，无需改配置重新发布。
 */

import { NextRequest, NextResponse } from "next/server";
import { decodeCredential, TOKEN_COOKIE } from "@/lib/auth";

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

/**
 * 把凭据透传给后续处理。
 * 这两个头只在服务端内部流转，不会回传客户端；
 * 客户端自己伪造的同名头会被这里覆盖。
 */
function passThrough(
  req: NextRequest,
  user: string,
  pass: string,
  internal = false
): NextResponse {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-auth-user", user);
  requestHeaders.set("x-auth-pass", pass);
  if (internal) requestHeaders.set("x-auth-internal", "1");
  else requestHeaders.delete("x-auth-internal");
  return NextResponse.next({ request: { headers: requestHeaders } });
}

/**
 * 匿名放行，但必须把内部凭据头清干净。
 *
 * 为什么不能直接用 NextResponse.next()：中间件透传的是「原始请求头」，
 * 客户端自带的 x-auth-internal / x-auth-user 会一并送到路由里。
 * 而 requireUser() 见到 x-auth-internal=1 就免密放行为管理员，
 * 于是伪造该头即可越权。走匿名分支时务必显式删除。
 */
function passAnonymous(req: NextRequest): NextResponse {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete("x-auth-internal");
  requestHeaders.delete("x-auth-user");
  requestHeaders.delete("x-auth-pass");
  return NextResponse.next({ request: { headers: requestHeaders } });
}

function deny(req: NextRequest): NextResponse {
  const isApi = req.nextUrl.pathname.startsWith("/api/");
  if (!isApi) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return NextResponse.json(
    { ok: false, error: "未提供身份凭据" },
    { status: 401 }
  );
}

/** 依次尝试四种入口，只解析凭据，不校验密码 */
function resolveCredential(
  req: NextRequest
): { user: string; pass: string } | null {
  const q = req.nextUrl.searchParams.get("_token");
  if (q) {
    const c = decodeCredential(q);
    if (c) return c;
  }

  const h = req.headers.get("x-auth-token");
  if (h) {
    const c = decodeCredential(h);
    if (c) return c;
  }

  const cookie = req.cookies.get(TOKEN_COOKIE)?.value;
  if (cookie) {
    const c = decodeCredential(cookie);
    if (c) return c;
  }

  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Basic ")) {
    const c = decodeCredential(authHeader.slice(6));
    if (c) return c;
  }

  return null;
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // 登录页与登录接口：匿名可访问
  if (pathname === "/login" || pathname === "/api/login") {
    return passAnonymous(req);
  }

  // 成员名单：登录页需要先列出成员让人选择，故读取操作开放。
  // 只返回昵称与头像；带密码的明细由 API 层再校验管理员身份。
  if (pathname === "/api/users" && req.method === "GET") {
    return passAnonymous(req);
  }

  // 本地 / 内网直连（自身服务器或开发机）免密，视为管理员。
  // 云端 Host 为应用域名，不满足下面的格式，因此线上始终走凭据校验。
  const host = req.headers.get("host") || "";
  if (isInternal(host)) {
    return passThrough(req, "admin", "", true);
  }

  const cred = resolveCredential(req);
  if (!cred) return deny(req);
  return passThrough(req, cred.user, cred.pass);
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
