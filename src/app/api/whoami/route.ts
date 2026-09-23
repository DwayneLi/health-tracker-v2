/**
 * 当前身份探测
 *
 * GET /api/whoami → { ok: true, user } 或 401
 *
 * 前端用它判断「服务端是否已认可当前凭据」，
 * 避免刷新页面后重复要求输密码（Cookie 还在就不该再问）。
 */

import { NextRequest, NextResponse } from "next/server";
import { requireUser, unauthorized } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  return NextResponse.json({ ok: true, user });
}
