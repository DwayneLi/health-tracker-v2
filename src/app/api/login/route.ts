/**
 * 登录 / 登出
 *
 * 校验来源已从环境变量 APP_AUTH 改为数据库 app_users 表，
 * 成员与密码由管理员在设置页维护。
 *
 * Cookie 刻意设为「会话级」——不写 maxAge / expires：
 * 关闭浏览器即失效，对应需求「密码验证在打开网页期间一直有效」。
 */

import { NextRequest, NextResponse } from "next/server";
import { verifyUser } from "@/lib/users";
import { TOKEN_COOKIE } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "请求格式错误" },
      { status: 400 }
    );
  }

  const user = String(body.user || "").trim();
  const pass = String(body.pass || "");

  if (!user || !pass) {
    return NextResponse.json(
      { ok: false, error: "请选择成员并输入密码" },
      { status: 400 }
    );
  }

  const matched = await verifyUser(user, pass);
  if (!matched) {
    return NextResponse.json(
      { ok: false, error: "密码不正确" },
      { status: 401 }
    );
  }

  const token = Buffer.from(`${user}:${pass}`, "utf-8").toString("base64");
  const res = NextResponse.json({ ok: true, user: matched });

  res.cookies.set(TOKEN_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    // 网关终结 TLS，应用侧看到的是 http，因此固定 false。
    // httpOnly + sameSite=lax 已能防 XSS 窃取与跨站提交。
    secure: false,
    path: "/",
  });

  return res;
}

/** 登出：清掉 Cookie */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(TOKEN_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
