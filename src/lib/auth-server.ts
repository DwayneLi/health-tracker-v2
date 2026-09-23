/**
 * 服务端鉴权工具
 *
 * 职责划分：
 *   - middleware：解析凭据（URL / Cookie / 请求头 / Basic）并透传给后续处理
 *   - 本模块    ：校验凭据是否真的有效（比对数据库中的密码）
 *
 * 之所以拆开：middleware 跑在 Edge Runtime，每个请求都查库成本高；
 * 校验需要读数据库、且要带缓存，放在 Node 侧的 API 层更合适。
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyUser, getUser, type AppUser } from "./users";

/** 读取 middleware 透传的凭据并校验，失败返回 null */
export async function requireUser(req: NextRequest): Promise<AppUser | null> {
  // 本地 / 内网直连：middleware 已确认来源可信，免密视为管理员。
  // 该标记只由 middleware 写入，客户端伪造的同名头会被覆盖。
  if (req.headers.get("x-auth-internal") === "1") {
    const admin = await getUser("admin");
    if (admin) return admin;
    return {
      user_id: "admin",
      display_name: "管理员",
      avatar: "",
      is_admin: true,
      sort_order: 0,
    };
  }

  const userId = req.headers.get("x-auth-user") || "";
  const password = req.headers.get("x-auth-pass") || "";
  if (!userId || !password) return null;
  return verifyUser(userId, password);
}

/** 同上，但额外要求管理员身份 */
export async function requireAdmin(req: NextRequest): Promise<AppUser | null> {
  const user = await requireUser(req);
  if (!user || !user.is_admin) return null;
  return user;
}

/** 鉴权失败的统一响应，前端据此跳回登录页 */
export function unauthorized(message = "身份验证已失效，请重新输入密码") {
  return NextResponse.json({ ok: false, error: message }, { status: 401 });
}

/** 权限不足（已登录但不是管理员） */
export function forbidden(message = "只有管理员可以管理家庭成员") {
  return NextResponse.json({ ok: false, error: message }, { status: 403 });
}
