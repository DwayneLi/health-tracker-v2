/**
 * CloudBase PostgreSQL 访问封装（PostgREST 兼容 HTTP API）
 *
 * 数据层各模块（excel.ts 业务数据 / users.ts 账号数据）共用这一份
 * 连接配置与请求封装，避免 API Key 读取逻辑散落多处。
 *
 * 认证：Authorization: Bearer <API Key>
 *   Key 映射 service_role，绕过 RLS，仅限服务端使用，绝不可下发前端。
 */

const ENV_ID = process.env.CLOUDBASE_ENV_ID || "tgserver-d2g8b8pya55f47668";
const API_KEY = process.env.CLOUDBASE_APIKEY || "";
const REST_BASE = `https://${ENV_ID}.api.tcloudbasegateway.com/v1/rdb/rest`;

/**
 * 环境自检：缺密钥时立刻抛错。
 * 数据层在请求处理前调用一次，避免问题拖到第一次读写才暴露。
 */
export function assertPgConfigured(): void {
  if (!API_KEY) {
    throw new Error("缺少 CLOUDBASE_APIKEY 环境变量");
  }
}

export async function rest<T = unknown>(
  path: string,
  init: RequestInit & { prefer?: string } = {}
): Promise<T> {
  if (!API_KEY) {
    throw new Error("缺少 CLOUDBASE_APIKEY 环境变量");
  }
  const { prefer, headers: extraHeaders, ...others } = init;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${API_KEY}`,
    "Content-Type": "application/json",
    ...(prefer ? { Prefer: prefer } : {}),
    ...((extraHeaders as Record<string, string>) || {}),
  };

  const res = await fetch(`${REST_BASE}/${path}`, {
    ...others,
    headers,
    cache: "no-store",
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `数据库请求失败 [${res.status}] ${path} :: ${text.slice(0, 300)}`
    );
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}
