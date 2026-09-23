/**
 * 认证凭据工具
 *
 * 支持多种入口，适配不同部署环境：
 *  1. URL query  ?_token=<base64(user:pass)>     —— Apple Health 快捷指令
 *  2. 请求头     x-auth-token: <base64>          —— 自定义客户端
 *  3. Cookie     ht_token=<base64>               —— 浏览器网页登录
 *  4. Basic Auth Authorization: Basic <base64>   —— 本地 / 内网服务器（向后兼容）
 *
 * 某些云平台网关会占用 Authorization 头，因此 1~3 是主通道。
 */

export function parseAccounts(auth: string | undefined): Record<string, string> {
  const accounts: Record<string, string> = {};
  if (!auth) return accounts;
  for (const entry of auth.split(",")) {
    const [u, p] = entry.split(":");
    if (u && u.trim()) accounts[u.trim()] = (p || "").trim();
  }
  return accounts;
}

/** 把 base64 凭据解成 user:pass，失败返回 null */
export function decodeCredential(encoded: string): { user: string; pass: string } | null {
  try {
    const decoded = atob(encoded.trim());
    const idx = decoded.indexOf(":");
    if (idx <= 0) return null;
    return { user: decoded.slice(0, idx), pass: decoded.slice(idx + 1) };
  } catch {
    return null;
  }
}

/** 校验凭据是否匹配账号表，通过返回用户名 */
export function matchAccount(
  cred: { user: string; pass: string } | null,
  accounts: Record<string, string>
): string | null {
  if (!cred) return null;
  if (accounts[cred.user] && accounts[cred.user] === cred.pass) return cred.user;
  return null;
}

export const TOKEN_COOKIE = "ht_token";
