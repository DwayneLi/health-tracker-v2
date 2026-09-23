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
 *
 * 注意：本模块只负责「解码凭据」，不负责「判定凭据是否有效」。
 * 账号已从环境变量 APP_AUTH 迁到数据库 app_users 表，
 * 校验统一由 src/lib/users.ts 的 verifyUser() 完成。
 */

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

export const TOKEN_COOKIE = "ht_token";
