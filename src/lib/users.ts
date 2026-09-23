/**
 * 家庭成员账号（app_users 表）
 *
 * 背景：原先账号写死在环境变量 APP_AUTH，新增成员或改密码都要改配置
 * 并重新发布应用。现在账号存数据库，管理员在设置页即可增删改。
 *
 * 密码按用户选择「明文保存」，便于管理员随时查看并告知家人。
 * 表本身只通过服务端 API Key 访问，不下发前端；对外接口一律剔除密码字段。
 */

import { rest } from "./pg";

export interface AppUser {
  user_id: string;
  display_name: string;
  avatar: string;
  is_admin: boolean;
  sort_order: number;
}

export interface AppUserWithPassword extends AppUser {
  password: string;
}

/** 对外返回的列（不含密码） */
const PUBLIC_COLS = "user_id,display_name,avatar,is_admin,sort_order";
const ORDER = "sort_order.asc,user_id.asc";

/** 列出全部成员（不含密码）—— 登录页与角色切换器使用 */
export async function listUsers(): Promise<AppUser[]> {
  const rows = await rest<AppUser[]>(
    `app_users?select=${PUBLIC_COLS}&order=${ORDER}`
  );
  return rows || [];
}

/** 列出全部成员（含明文密码）—— 仅管理员可调用 */
export async function listUsersWithPasswords(): Promise<AppUserWithPassword[]> {
  const rows = await rest<AppUserWithPassword[]>(
    `app_users?select=${PUBLIC_COLS},password&order=${ORDER}`
  );
  return rows || [];
}

// ------------------------------------------------------------------
// 凭据校验（带缓存）
//
// 每个 API 请求都要校验身份，若每次都打数据库会明显拖慢响应。
// 这里以 user_id 为键缓存整行，TTL 60 秒；增删改成员时主动失效。
// ------------------------------------------------------------------

const CACHE_TTL_MS = 60_000;
const credCache = new Map<
  string,
  { row: AppUserWithPassword | null; at: number }
>();

export function invalidateUserCache(userId?: string): void {
  if (userId) credCache.delete(userId);
  else credCache.clear();
}

async function fetchUserRow(
  userId: string
): Promise<AppUserWithPassword | null> {
  const cached = credCache.get(userId);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.row;

  const rows = await rest<AppUserWithPassword[]>(
    `app_users?select=${PUBLIC_COLS},password&user_id=eq.${encodeURIComponent(
      userId
    )}&limit=1`
  );
  const row = rows && rows.length ? rows[0] : null;
  credCache.set(userId, { row, at: Date.now() });
  return row;
}

/** 按 user_id 取成员（不含密码） */
export async function getUser(userId: string): Promise<AppUser | null> {
  const row = await fetchUserRow(userId);
  if (!row) return null;
  return {
    user_id: row.user_id,
    display_name: row.display_name,
    avatar: row.avatar,
    is_admin: row.is_admin,
    sort_order: row.sort_order,
  };
}

/** 校验「用户名 + 密码」，通过则返回成员信息，否则 null */
export async function verifyUser(
  userId: string,
  password: string
): Promise<AppUser | null> {
  if (!userId || !password) return null;
  try {
    const row = await fetchUserRow(userId);
    if (!row || row.password !== password) return null;
    return {
      user_id: row.user_id,
      display_name: row.display_name,
      avatar: row.avatar,
      is_admin: row.is_admin,
      sort_order: row.sort_order,
    };
  } catch {
    // 数据库异常时按「校验失败」处理，避免误放行
    return null;
  }
}

// ------------------------------------------------------------------
// 成员增删改
// ------------------------------------------------------------------

/** 规范化 user_id：小写、仅保留字母数字下划线连字符 */
export function normalizeUserId(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
}

export async function createUser(input: {
  user_id: string;
  display_name: string;
  password: string;
  avatar?: string;
  is_admin?: boolean;
}): Promise<AppUser> {
  const userId = normalizeUserId(input.user_id);

  // 排序号接着排，保证界面顺序稳定
  const existing = await listUsers();
  const nextOrder =
    existing.reduce((max, u) => Math.max(max, u.sort_order || 0), 0) + 1;

  const rows = await rest<AppUser[]>("app_users", {
    method: "POST",
    prefer: "return=representation",
    body: JSON.stringify({
      user_id: userId,
      display_name: input.display_name.trim(),
      password: input.password,
      avatar: input.avatar || "",
      is_admin: !!input.is_admin,
      sort_order: nextOrder,
    }),
  });

  invalidateUserCache(userId);
  return rows[0];
}

export async function updateUser(
  userId: string,
  patch: {
    display_name?: string;
    password?: string;
    avatar?: string;
    is_admin?: boolean;
  }
): Promise<AppUser> {
  const body: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.display_name !== undefined)
    body.display_name = patch.display_name.trim();
  if (patch.password !== undefined) body.password = patch.password;
  if (patch.avatar !== undefined) body.avatar = patch.avatar;
  if (patch.is_admin !== undefined) body.is_admin = patch.is_admin;

  const rows = await rest<AppUser[]>(
    `app_users?user_id=eq.${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      prefer: "return=representation",
      body: JSON.stringify(body),
    }
  );

  invalidateUserCache(userId);
  return rows[0];
}

/** 删除成员账号（其业务数据保留在库中，需另行处理） */
export async function deleteUser(userId: string): Promise<void> {
  await rest(`app_users?user_id=eq.${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
  invalidateUserCache(userId);
}

/** 管理员人数（用于防止把最后一个管理员删掉） */
export async function countAdmins(): Promise<number> {
  const rows = await rest<AppUser[]>(
    `app_users?select=user_id&is_admin=eq.true`
  );
  return (rows || []).length;
}
