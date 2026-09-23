/**
 * 家庭成员管理接口
 *
 *   GET    /api/users                 列出成员（昵称、头像，不含密码）
 *   GET    /api/users?withPassword=1  列出成员含明文密码（仅管理员）
 *   POST   /api/users                 新增成员（仅管理员）
 *   PATCH  /api/users                 修改昵称 / 密码 / 头像（仅管理员）
 *   DELETE /api/users?user_id=xxx     删除成员（仅管理员）
 *
 * GET 列表在 middleware 层放行（登录页需要先列出成员让人选择），
 * 因此本文件对「带密码的明细」额外做管理员校验。
 */

import { NextRequest, NextResponse } from "next/server";
import {
  listUsers,
  listUsersWithPasswords,
  createUser,
  updateUser,
  deleteUser,
  countAdmins,
  normalizeUserId,
} from "@/lib/users";
import {
  requireUser,
  requireAdmin,
  unauthorized,
  forbidden,
} from "@/lib/auth-server";

export const dynamic = "force-dynamic";

/** 已登录但不是管理员 → 403；完全未登录 → 401 */
async function denyByRole(req: NextRequest) {
  const anyone = await requireUser(req);
  return anyone ? forbidden() : unauthorized();
}

export async function GET(req: NextRequest) {
  const withPassword = req.nextUrl.searchParams.get("withPassword") === "1";

  if (!withPassword) {
    return NextResponse.json({ ok: true, users: await listUsers() });
  }

  const admin = await requireAdmin(req);
  if (!admin) return denyByRole(req);

  return NextResponse.json({
    ok: true,
    users: await listUsersWithPasswords(),
    current: admin,
  });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return denyByRole(req);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "请求格式错误" },
      { status: 400 }
    );
  }

  const userId = normalizeUserId(String(body.user_id || ""));
  const displayName = String(body.display_name || "").trim();
  const password = String(body.password || "");

  if (userId.length < 2 || userId.length > 20) {
    return NextResponse.json(
      { ok: false, error: "登录名需为 2-20 位字母、数字、下划线或连字符" },
      { status: 400 }
    );
  }
  if (!displayName || displayName.length > 20) {
    return NextResponse.json(
      { ok: false, error: "昵称不能为空，且不超过 20 个字" },
      { status: 400 }
    );
  }
  if (password.length < 4 || password.length > 32) {
    return NextResponse.json(
      { ok: false, error: "密码需为 4-32 位" },
      { status: 400 }
    );
  }

  const existing = await listUsers();
  if (existing.some((u) => u.user_id === userId)) {
    return NextResponse.json(
      { ok: false, error: `登录名「${userId}」已被占用` },
      { status: 409 }
    );
  }

  const user = await createUser({
    user_id: userId,
    display_name: displayName,
    password,
    avatar: String(body.avatar || ""),
    is_admin: !!body.is_admin,
  });

  return NextResponse.json({ ok: true, user });
}

export async function PATCH(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return denyByRole(req);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "请求格式错误" },
      { status: 400 }
    );
  }

  const targetId = normalizeUserId(String(body.user_id || ""));
  if (!targetId) {
    return NextResponse.json(
      { ok: false, error: "缺少 user_id" },
      { status: 400 }
    );
  }

  const patch: {
    display_name?: string;
    password?: string;
    avatar?: string;
    is_admin?: boolean;
  } = {};

  if (body.display_name !== undefined) {
    const dn = String(body.display_name).trim();
    if (!dn || dn.length > 20) {
      return NextResponse.json(
        { ok: false, error: "昵称不能为空，且不超过 20 个字" },
        { status: 400 }
      );
    }
    patch.display_name = dn;
  }

  if (body.password !== undefined) {
    const pw = String(body.password);
    if (pw.length < 4 || pw.length > 32) {
      return NextResponse.json(
        { ok: false, error: "密码需为 4-32 位" },
        { status: 400 }
      );
    }
    patch.password = pw;
  }

  if (body.avatar !== undefined) patch.avatar = String(body.avatar);

  if (body.is_admin !== undefined) {
    // 不允许把最后一名管理员降级，否则没人能再管理成员
    if (!body.is_admin && (await countAdmins()) <= 1) {
      const target = (await listUsers()).find((u) => u.user_id === targetId);
      if (target?.is_admin) {
        return NextResponse.json(
          { ok: false, error: "至少需要保留一名管理员" },
          { status: 400 }
        );
      }
    }
    patch.is_admin = !!body.is_admin;
  }

  const user = await updateUser(targetId, patch);
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "成员不存在" },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true, user });
}

export async function DELETE(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return denyByRole(req);

  const targetId = normalizeUserId(
    req.nextUrl.searchParams.get("user_id") || ""
  );

  if (!targetId) {
    return NextResponse.json(
      { ok: false, error: "缺少 user_id" },
      { status: 400 }
    );
  }
  if (targetId === admin.user_id) {
    return NextResponse.json(
      { ok: false, error: "不能删除当前正在使用的成员" },
      { status: 400 }
    );
  }

  const target = (await listUsers()).find((u) => u.user_id === targetId);
  if (!target) {
    return NextResponse.json(
      { ok: false, error: "成员不存在" },
      { status: 404 }
    );
  }
  if (target.is_admin && (await countAdmins()) <= 1) {
    return NextResponse.json(
      { ok: false, error: "至少需要保留一名管理员" },
      { status: 400 }
    );
  }

  await deleteUser(targetId);
  return NextResponse.json({ ok: true, removed: targetId });
}
