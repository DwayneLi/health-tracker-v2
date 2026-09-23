import { NextRequest, NextResponse } from "next/server";
import { parseAccounts, TOKEN_COOKIE } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** 登录：校验账号密码，成功后写入 httpOnly Cookie */
export async function POST(req: NextRequest) {
  const accounts = parseAccounts(process.env.APP_AUTH);
  let user = "";
  let pass = "";

  try {
    const body = await req.json();
    user = String(body.user || "").trim();
    pass = String(body.pass || "");
  } catch {
    return NextResponse.json({ ok: false, error: "请求格式错误" }, { status: 400 });
  }

  if (!accounts[user] || accounts[user] !== pass) {
    return NextResponse.json({ ok: false, error: "用户名或密码错误" }, { status: 401 });
  }

  const token = Buffer.from(`${user}:${pass}`, "utf-8").toString("base64");
  const res = NextResponse.json({ ok: true, user });
  // secure 固定 false：网关终结 TLS，应用侧看到的是 http。
  // httpOnly + sameSite=lax 已能防 XSS 窃取与跨站提交，https 下同样正常收发。
  const isHttps = false;
  res.cookies.set(TOKEN_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
}

/** 注销：清除 Cookie */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(TOKEN_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
