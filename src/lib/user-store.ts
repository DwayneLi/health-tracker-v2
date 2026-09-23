/**
 * 客户端角色与凭据存储
 *
 * 两个浏览器存储分工不同：
 *   localStorage   ht_current_user   当前角色，跨会话记忆（下次打开还是这个人）
 *   sessionStorage ht_creds          已验证角色的密码，只在当前标签页存活
 *
 * 后者刻意用 sessionStorage：关掉标签页即失效，
 * 对应需求「密码验证在打开网页期间一直有效」——
 * 同一标签页内反复录入不再被打扰，关掉后需重新验证。
 *
 * 服务端身份仍由 httpOnly Cookie（ht_token）承载，这里只负责
 * 记住「当前是谁」以及「这个标签页验证过哪些人」，不改动服务端认证。
 */

const CURRENT_KEY = "ht_current_user";
const CREDS_KEY = "ht_creds";

function readCreds(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.sessionStorage.getItem(CREDS_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeCreds(creds: Record<string, string>): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(CREDS_KEY, JSON.stringify(creds));
}

/** 当前角色 user_id（跨会话记忆） */
export function getCurrentUserId(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(CURRENT_KEY) || "";
}

export function setCurrentUserId(userId: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CURRENT_KEY, userId);
}

/** 取某个角色在当前标签页已保存的密码 */
export function getCredential(userId: string): string | null {
  const v = readCreds()[userId];
  return v === undefined ? null : v;
}

export function saveCredential(userId: string, password: string): void {
  const creds = readCreds();
  creds[userId] = password;
  writeCreds(creds);
}

export function clearCredential(userId: string): void {
  const creds = readCreds();
  delete creds[userId];
  writeCreds(creds);
}

export function clearAllCredentials(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(CREDS_KEY);
}

/** 当前标签页里已验证过的角色 */
export function verifiedUserIds(): string[] {
  return Object.keys(readCreds());
}

/** 调后端登录接口 —— 成功后服务端会写入会话级 Cookie */
export async function postLogin(
  userId: string,
  password: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: userId, pass: password }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, error: data?.error };
  } catch {
    return { ok: false, error: "网络错误，请重试" };
  }
}

/** 登出：清服务端 Cookie 与本标签页全部凭据 */
export async function postLogout(): Promise<void> {
  try {
    await fetch("/api/login", { method: "DELETE" });
  } catch {
    /* 忽略网络错误，本地照常清理 */
  }
  clearAllCredentials();
}
