/**
 * 数据层 — CloudBase PostgreSQL（PG 模式）
 *
 * v3 改造（2026-09）：
 *   - 存储从「服务器本地 Excel 文件」迁移到「CloudBase PostgreSQL」
 *   - 通过 CloudBase PG HTTP API（PostgREST 兼容）访问，服务端专用
 *   - 多用户：由「每个用户一个 Excel 文件」改为「单表 + user_id 列隔离」
 *   - 所有函数由同步改为异步（网络 IO）
 *
 * 设计约束：对外导出的函数名、参数、返回结构保持与 v2 完全一致，
 * 因此 8 个页面零改动，5 个 API 路由只需在调用处加 await。
 *
 * 原 Excel 实现保留在 git 历史中（如需回滚）。
 */

import * as XLSX from "xlsx";
import { AsyncLocalStorage } from "async_hooks";
import { formatDateBeijing } from "./date";

// ============================================================
// 配置
// ============================================================

const ENV_ID = process.env.CLOUDBASE_ENV_ID || "tgserver-d2g8b8pya55f47668";
const API_KEY = process.env.CLOUDBASE_APIKEY || "";
const REST_BASE = `https://${ENV_ID}.api.tcloudbasegateway.com/v1/rdb/rest`;

/**
 * 多用户：user_id 列隔离
 * - admin（或空）→ user_id = 'admin'
 * - family         → user_id = 'family'
 */
export function filePathFor(user?: string): string {
  const safe = String(user || "admin").replace(/[^a-zA-Z0-9_-]/g, "");
  return `pg://${safe || "admin"}`;
}

/** 用户上下文（AsyncLocalStorage）：API 请求处理期间指定当前用户 */
const userStore = new AsyncLocalStorage<string>();

export function withUser<T>(user: string, fn: () => T): T {
  return userStore.run(user, fn);
}

/** 从请求头读取当前登录用户（middleware 写入 x-auth-user） */
export function getUser(req: {
  headers: { get(name: string): string | null };
}): string {
  return req.headers.get("x-auth-user") || "admin";
}

function currentUser(): string {
  const raw = userStore.getStore() || "admin";
  const safe = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  return safe || "admin";
}

// Sheet 名称常量（与 v2 一致，对外契约不变）
export const SHEETS = {
  WEIGHT: "体重记录",
  BODY_FAT: "体脂率记录",
  DIET: "饮食记录",
  DIET_SUMMARY: "饮食汇总",
  SLEEP: "睡眠记录",
  ACTIVE_ENERGY: "活动卡路里",
  STRENGTH_TRAINING: "力量训练",
  CARDIO_TRAINING: "有氧训练",
  TRAINING_V1: "训练记录",
  GOAL: "目标设定",
  SUGGESTIONS: "智能建议日志",
} as const;

// ============================================================
// Sheet ↔ PG 表映射
// ============================================================

type ColType = "text" | "numeric" | "int" | "date" | "ts" | "bool";

interface SheetSpec {
  /** PG 表名 */
  table: string;
  /** 中文列名 → { 数据库列名, 类型 }，顺序即 Excel 表头顺序 */
  cols: Record<string, { col: string; type: ColType }>;
  /** ORDER BY 表达式 */
  order: string;
  /** upsert 冲突键；无唯一约束的表不设（只能追加） */
  conflict?: string;
}

const SPECS: Record<string, SheetSpec> = {
  [SHEETS.WEIGHT]: {
    table: "weight_records",
    cols: {
      日期: { col: "record_date", type: "date" },
      "体重(kg)": { col: "weight_kg", type: "numeric" },
      数据来源: { col: "source", type: "text" },
      备注: { col: "note", type: "text" },
      同步时间: { col: "synced_at", type: "ts" },
    },
    order: "record_date.asc,id.asc",
    conflict: "user_id,record_date",
  },
  [SHEETS.BODY_FAT]: {
    table: "body_fat_records",
    cols: {
      日期: { col: "record_date", type: "date" },
      "体脂率(%)": { col: "body_fat_pct", type: "numeric" },
      数据来源: { col: "source", type: "text" },
      备注: { col: "note", type: "text" },
      同步时间: { col: "synced_at", type: "ts" },
    },
    order: "record_date.asc,id.asc",
    conflict: "user_id,record_date",
  },
  [SHEETS.DIET]: {
    table: "diet_records",
    cols: {
      日期: { col: "record_date", type: "date" },
      记录时间: { col: "recorded_at", type: "text" },
      餐次: { col: "meal", type: "text" },
      食物描述: { col: "food_desc", type: "text" },
      份量估计: { col: "portion", type: "text" },
      "热量(kcal)": { col: "calories", type: "numeric" },
      "蛋白质(g)": { col: "protein_g", type: "numeric" },
      "碳水(g)": { col: "carbs_g", type: "numeric" },
      "脂肪(g)": { col: "fat_g", type: "numeric" },
      备注: { col: "note", type: "text" },
    },
    order: "record_date.asc,id.asc",
  },
  [SHEETS.DIET_SUMMARY]: {
    table: "diet_summaries",
    cols: {
      日期: { col: "record_date", type: "date" },
      总热量: { col: "total_calories", type: "numeric" },
      总蛋白质: { col: "total_protein_g", type: "numeric" },
      总碳水: { col: "total_carbs_g", type: "numeric" },
      总脂肪: { col: "total_fat_g", type: "numeric" },
      餐次数: { col: "meal_count", type: "int" },
    },
    order: "record_date.asc,id.asc",
    conflict: "user_id,record_date",
  },
  [SHEETS.SLEEP]: {
    table: "sleep_records",
    cols: {
      日期: { col: "record_date", type: "date" },
      "睡眠时长(小时)": { col: "sleep_hours", type: "numeric" },
      "卧床时长(小时)": { col: "bed_hours", type: "numeric" },
      数据来源: { col: "source", type: "text" },
      备注: { col: "note", type: "text" },
      同步时间: { col: "synced_at", type: "ts" },
    },
    order: "record_date.asc,id.asc",
    conflict: "user_id,record_date",
  },
  [SHEETS.ACTIVE_ENERGY]: {
    table: "active_energy_records",
    cols: {
      日期: { col: "record_date", type: "date" },
      "活动卡路里(kcal)": { col: "active_kcal", type: "numeric" },
      数据来源: { col: "source", type: "text" },
      同步时间: { col: "synced_at", type: "ts" },
    },
    order: "record_date.asc,id.asc",
    conflict: "user_id,record_date",
  },
  [SHEETS.STRENGTH_TRAINING]: {
    table: "strength_trainings",
    cols: {
      日期: { col: "record_date", type: "date" },
      训练类型: { col: "training_type", type: "text" },
      "卡路里(kcal)": { col: "calories", type: "numeric" },
      "疲劳度(RPE)": { col: "rpe", type: "numeric" },
      备注: { col: "note", type: "text" },
    },
    order: "record_date.asc,id.asc",
  },
  [SHEETS.CARDIO_TRAINING]: {
    table: "cardio_trainings",
    cols: {
      日期: { col: "record_date", type: "date" },
      训练类型: { col: "training_type", type: "text" },
      "卡路里(kcal)": { col: "calories", type: "numeric" },
      "疲劳度(RPE)": { col: "rpe", type: "numeric" },
      备注: { col: "note", type: "text" },
    },
    order: "record_date.asc,id.asc",
  },
  [SHEETS.TRAINING_V1]: {
    table: "training_records_v1",
    cols: {
      日期: { col: "record_date", type: "date" },
      训练标题: { col: "title", type: "text" },
      训练部位: { col: "body_part", type: "text" },
      动作名称: { col: "exercise", type: "text" },
      组数: { col: "sets", type: "int" },
      每组详情: { col: "set_detail", type: "text" },
      "总容量(kg)": { col: "total_volume", type: "numeric" },
      "疲劳度(RPE)": { col: "rpe", type: "numeric" },
      训练开始: { col: "started_at", type: "text" },
      训练结束: { col: "ended_at", type: "text" },
      来源: { col: "source", type: "text" },
    },
    order: "id.asc",
  },
  [SHEETS.GOAL]: {
    table: "goals",
    cols: {
      设定日期: { col: "set_date", type: "date" },
      "目标体重(kg)": { col: "target_weight_kg", type: "numeric" },
      目标日期: { col: "target_date", type: "date" },
      "起始体重(kg)": { col: "start_weight_kg", type: "numeric" },
      "每周减重百分比(%)": { col: "weekly_pct", type: "numeric" },
      "当前周应减(kg)": { col: "current_week_target_kg", type: "numeric" },
      "每日热量目标(kcal)": { col: "daily_calorie_target", type: "numeric" },
      "TDEE(kcal)": { col: "tdee", type: "numeric" },
      "蛋白质基准(g/kg)": { col: "protein_per_kg", type: "numeric" },
      自动计算热量: { col: "auto_calculate", type: "text" },
    },
    order: "user_id.asc",
    conflict: "user_id",
  },
  [SHEETS.SUGGESTIONS]: {
    table: "suggestions",
    cols: {
      日期: { col: "record_date", type: "date" },
      建议类型: { col: "suggestion_type", type: "text" },
      触发条件: { col: "trigger_condition", type: "text" },
      建议内容: { col: "content", type: "text" },
      是否已读: { col: "is_read", type: "bool" },
    },
    order: "record_date.asc,id.asc",
  },
};

/** 各 Sheet 的表头（由映射表推导，保持与 v2 一致的顺序） */
const HEADERS: Record<string, string[]> = Object.fromEntries(
  Object.entries(SPECS).map(([sheet, spec]) => [sheet, Object.keys(spec.cols)])
);

// ============================================================
// HTTP 请求封装（PostgREST 兼容）
// ============================================================

async function rest<T = unknown>(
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

// ============================================================
// 行数据转换（中文列名 ↔ 数据库列名）
// ============================================================

function toDbValue(v: unknown, type: ColType): unknown {
  const isEmpty = v === undefined || v === null || v === "";
  if (isEmpty) {
    if (type === "text") return "";
    if (type === "bool") return false;
    return null;
  }
  switch (type) {
    case "numeric":
    case "int": {
      const n = typeof v === "number" ? v : parseFloat(String(v));
      if (isNaN(n)) return null;
      return type === "int" ? Math.round(n) : n;
    }
    case "date": {
      const s = String(v).slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
    }
    case "ts":
      return String(v);
    case "bool":
      return v === true || v === "true" || v === "是" || v === 1 || v === "1";
    default:
      return String(v);
  }
}

function toDbRow(
  row: Record<string, unknown>,
  spec: SheetSpec,
  userId: string
): Record<string, unknown> {
  const out: Record<string, unknown> = { user_id: userId };
  for (const [cn, def] of Object.entries(spec.cols)) {
    if (Object.prototype.hasOwnProperty.call(row, cn)) {
      out[def.col] = toDbValue(row[cn], def.type);
    }
  }
  return out;
}

function fromDbRow(
  dbRow: Record<string, unknown>,
  spec: SheetSpec
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [cn, def] of Object.entries(spec.cols)) {
    const v = dbRow[def.col];
    if (v === null || v === undefined) {
      out[cn] = def.type === "bool" ? false : "";
    } else if (def.type === "numeric" || def.type === "int") {
      const n = typeof v === "number" ? v : parseFloat(String(v));
      out[cn] = isNaN(n) ? "" : n;
    } else if (def.type === "bool") {
      out[cn] = v === true || v === "true";
    } else {
      out[cn] = String(v);
    }
  }
  return out;
}

// ============================================================
// 环境自检（PG 模式下表结构由 migration 创建）
// ============================================================

export async function ensureFile(): Promise<void> {
  if (!API_KEY) {
    throw new Error("缺少 CLOUDBASE_APIKEY 环境变量");
  }
}

// ============================================================
// 读取操作
// ============================================================

/** 读取指定 Sheet 的所有行（不含表头），按日期升序 */
export async function readSheet(
  sheetName: string
): Promise<Record<string, unknown>[]> {
  const spec = SPECS[sheetName];
  if (!spec) return [];
  const qs = new URLSearchParams({
    select: "*",
    order: spec.order,
    limit: "20000",
  });
  const rows = await rest<Record<string, unknown>[]>(
    `${spec.table}?user_id=eq.${encodeURIComponent(currentUser())}&${qs}`
  );
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => fromDbRow(r, spec));
}

/** 读取指定 Sheet 的第一行 */
export async function readFirstRow(
  sheetName: string
): Promise<Record<string, unknown> | null> {
  const rows = await readSheet(sheetName);
  return rows.length > 0 ? rows[0] : null;
}

/** 获取目标设定 */
export async function getGoal(): Promise<Record<string, unknown> | null> {
  return readFirstRow(SHEETS.GOAL);
}

// ============================================================
// 同步操作（Apple Health）
// ============================================================

/**
 * 按日期 upsert 并记录同步时间
 * 语义与原 Excel 版一致：只覆盖传入的字段，其余字段保留原值
 */
export async function syncRecord(
  sheetName: string,
  date: string,
  valueField: string,
  value: number,
  source: string
): Promise<void> {
  const spec = SPECS[sheetName];
  if (!spec) throw new Error(`未知 Sheet: ${sheetName}`);
  if (!spec.conflict) {
    throw new Error(`Sheet "${sheetName}" 不支持按日期同步`);
  }
  if (!spec.cols[valueField]) throw new Error(`未知字段: ${valueField}`);

  const user = currentUser();
  const syncTime = new Date().toISOString();

  // 读取当日已有行，保留未传入的字段（备注 / 卧床时长）
  const qs0 = new URLSearchParams({
    select: "*",
    record_date: `eq.${date}`,
    limit: "1",
  });
  const existingRaw = await rest<Record<string, unknown>[]>(
    `${spec.table}?user_id=eq.${encodeURIComponent(user)}&${qs0}`
  );
  const existing =
    Array.isArray(existingRaw) && existingRaw.length > 0
      ? fromDbRow(existingRaw[0], spec)
      : null;

  const merged: Record<string, unknown> = existing ? { ...existing } : {};
  merged["日期"] = date;
  merged[valueField] = value;
  merged["数据来源"] = source;
  merged["同步时间"] = syncTime;
  if (sheetName === SHEETS.SLEEP && merged["卧床时长(小时)"] === undefined) {
    merged["卧床时长(小时)"] = 0;
  }
  if (merged["备注"] === undefined) merged["备注"] = "";

  const payload = toDbRow(merged, spec, user);
  const qs = new URLSearchParams({ on_conflict: spec.conflict });
  await rest(`${spec.table}?${qs}`, {
    method: "POST",
    prefer: "return=minimal,resolution=merge-duplicates",
    body: JSON.stringify([payload]),
  });
}

/** 获取各数据源的同步状态 */
export async function getSyncStatus(): Promise<
  Record<
    string,
    {
      last_sync: string | null;
      status: "ok" | "warning" | "error" | "none";
      latest_value: number | null;
    }
  >
> {
  const now = Date.now();
  const H24 = 24 * 60 * 60 * 1000;
  const H48 = 48 * 60 * 60 * 1000;

  async function statusOf(
    sheetName: string,
    valueField: string
  ): Promise<{
    last_sync: string | null;
    status: "ok" | "warning" | "error" | "none";
    latest_value: number | null;
  }> {
    const spec = SPECS[sheetName];
    if (!spec) return { last_sync: null, status: "none", latest_value: null };

    // 取排序表达式里的第一个列名（去掉原有的 .asc/.desc 方向），再改成倒序
    const primaryKey = spec.order.split(",")[0].trim().split(".")[0];
    const qs = new URLSearchParams({
      select: "*",
      order: `${primaryKey}.desc`,
      limit: "1",
    });
    const rows = await rest<Record<string, unknown>[]>(
      `${spec.table}?user_id=eq.${encodeURIComponent(currentUser())}&${qs}`
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      return { last_sync: null, status: "none", latest_value: null };
    }

    const lastRow = fromDbRow(rows[0], spec);
    const latest_value = parseFloat(String(lastRow[valueField] || "")) || null;
    const syncTime =
      (lastRow["同步时间"] as string) || (lastRow["记录时间"] as string) || "";
    if (!syncTime) return { last_sync: null, status: "none", latest_value };

    const elapsed = now - new Date(syncTime).getTime();
    if (elapsed < H24)
      return { last_sync: syncTime, status: "ok", latest_value };
    if (elapsed < H48)
      return { last_sync: syncTime, status: "warning", latest_value };
    return { last_sync: syncTime, status: "error", latest_value };
  }

  const [weight, body_fat, sleep, active_energy] = await Promise.all([
    statusOf(SHEETS.WEIGHT, "体重(kg)"),
    statusOf(SHEETS.BODY_FAT, "体脂率(%)"),
    statusOf(SHEETS.SLEEP, "睡眠时长(小时)"),
    statusOf(SHEETS.ACTIVE_ENERGY, "活动卡路里(kcal)"),
  ]);

  return { weight, body_fat, sleep, active_energy };
}

// ============================================================
// 趋势数据聚合
// ============================================================

export interface TrendDataPoint {
  date: string;
  value: number;
}

export interface TrendStats {
  start: number;
  end: number;
  change: number;
  changePct: number;
  avg: number;
  min?: number;
  max?: number;
  trend: "rising" | "declining" | "stable";
  trendSlope: number;
}

export interface TrendData {
  period: { start: string; end: string; days: number };
  goal: {
    targetWeight: number;
    dailyCalories: number;
    weeklyPct: number;
  } | null;
  weight: { unit: string; data: TrendDataPoint[]; stats: TrendStats | null };
  bodyFat: { unit: string; data: TrendDataPoint[]; stats: TrendStats | null };
  sleep: {
    unit: string;
    data: TrendDataPoint[];
    stats: (TrendStats & { daysBelow7h: number }) | null;
  };
  activeEnergy: {
    unit: string;
    data: TrendDataPoint[];
    stats: (TrendStats & { total: number }) | null;
  };
  diet: {
    unit: string;
    summary: Record<string, unknown>[];
    stats: {
      avgDailyCalories: number;
      avgProtein: number;
      avgCarbs: number;
      avgFat: number;
      calorieGoalHitDays: number;
      calorieGoalHitRate: number;
    } | null;
  };
  syncStatus: Record<
    string,
    {
      last_sync: string | null;
      status: "ok" | "warning" | "error" | "none";
      latest_value: number | null;
    }
  >;
}

/** 从数据库聚合趋势数据（计算逻辑与 v2 一致） */
export async function getTrendData(days: number = 7): Promise<TrendData> {
  const [weights, fats, sleeps, activeEnergy, dietSummary, goal] =
    await Promise.all([
      readSheet(SHEETS.WEIGHT),
      readSheet(SHEETS.BODY_FAT),
      readSheet(SHEETS.SLEEP),
      readSheet(SHEETS.ACTIVE_ENERGY),
      readSheet(SHEETS.DIET_SUMMARY),
      getGoal(),
    ]);

  const end = new Date();
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  const startStr = formatDateBeijing(start);
  const endStr = formatDateBeijing(end);

  function filterByDate(
    rows: Record<string, unknown>[],
    valueField: string
  ): TrendDataPoint[] {
    return rows
      .filter(
        (r) => String(r["日期"]) >= startStr && String(r["日期"]) <= endStr
      )
      .map((r) => ({
        date: String(r["日期"]),
        value: parseFloat(String(r[valueField])) || 0,
      }));
  }

  function calcStats(data: TrendDataPoint[]): TrendStats | null {
    if (data.length < 2) return null;
    const values = data.map((d) => d.value);
    const startValue = values[0];
    const endValue = values[values.length - 1];
    const change = endValue - startValue;
    const changePct = startValue !== 0 ? (change / startValue) * 100 : 0;
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const min = Math.min(...values);
    const max = Math.max(...values);

    // 简单线性回归斜率
    const n = values.length;
    const xMean = (n - 1) / 2;
    const yMean = avg;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (i - xMean) * (values[i] - yMean);
      den += (i - xMean) ** 2;
    }
    const slope = den !== 0 ? num / den : 0;

    let trend: "rising" | "declining" | "stable";
    if (Math.abs(slope) < 0.01) trend = "stable";
    else if (slope > 0) trend = "rising";
    else trend = "declining";

    return {
      start: startValue,
      end: endValue,
      change,
      changePct,
      avg,
      min,
      max,
      trend,
      trendSlope: slope,
    };
  }

  const weightData = filterByDate(weights, "体重(kg)");
  const fatData = filterByDate(fats, "体脂率(%)");
  const sleepData = filterByDate(sleeps, "睡眠时长(小时)");
  const aeData = filterByDate(activeEnergy, "活动卡路里(kcal)");

  const sleepStats = calcStats(sleepData) as
    | (TrendStats & { daysBelow7h: number })
    | null;
  if (sleepStats) {
    sleepStats.daysBelow7h = sleepData.filter((d) => d.value < 7).length;
  }

  const aeStats = calcStats(aeData) as (TrendStats & { total: number }) | null;
  if (aeStats) {
    aeStats.total = aeData.reduce((s, d) => s + d.value, 0);
  }

  // 饮食汇总统计
  const dietInRange = dietSummary.filter(
    (r) => String(r["日期"]) >= startStr && String(r["日期"]) <= endStr
  );
  const dailyCalorieTarget = goal
    ? parseFloat(String(goal["每日热量目标(kcal)"])) || 2000
    : 2000;

  const dietStats =
    dietInRange.length > 0
      ? {
          avgDailyCalories:
            dietInRange.reduce(
              (s, r) => s + parseFloat(String(r["总热量"])) || 0,
              0
            ) / dietInRange.length,
          avgProtein:
            dietInRange.reduce(
              (s, r) => s + parseFloat(String(r["总蛋白质"])) || 0,
              0
            ) / dietInRange.length,
          avgCarbs:
            dietInRange.reduce(
              (s, r) => s + parseFloat(String(r["总碳水"])) || 0,
              0
            ) / dietInRange.length,
          avgFat:
            dietInRange.reduce(
              (s, r) => s + parseFloat(String(r["总脂肪"])) || 0,
              0
            ) / dietInRange.length,
          calorieGoalHitDays: dietInRange.filter(
            (r) => parseFloat(String(r["总热量"])) <= dailyCalorieTarget
          ).length,
          calorieGoalHitRate:
            dietInRange.filter(
              (r) => parseFloat(String(r["总热量"])) <= dailyCalorieTarget
            ).length / dietInRange.length,
        }
      : null;

  const syncStatus = await getSyncStatus();

  return {
    period: { start: startStr, end: endStr, days },
    goal: goal
      ? {
          targetWeight: parseFloat(String(goal["目标体重(kg)"])) || 0,
          dailyCalories: dailyCalorieTarget,
          weeklyPct: parseFloat(String(goal["每周减重百分比(%)"])) || 0,
        }
      : null,
    weight: {
      unit: "kg",
      data: weightData,
      stats: calcStats(weightData),
    },
    bodyFat: {
      unit: "%",
      data: fatData,
      stats: calcStats(fatData),
    },
    sleep: {
      unit: "hours",
      data: sleepData,
      stats: sleepStats,
    },
    activeEnergy: {
      unit: "kcal",
      data: aeData,
      stats: aeStats,
    },
    diet: {
      unit: "kcal",
      summary: dietInRange,
      stats: dietStats,
    },
    syncStatus,
  };
}

// ============================================================
// 写入操作 - 通用
// ============================================================

/** 向 Sheet 追加一行 */
export async function appendRow(
  sheetName: string,
  row: Record<string, unknown>
): Promise<void> {
  const spec = SPECS[sheetName];
  if (!spec) throw new Error(`Sheet "${sheetName}" 不存在`);
  await rest(spec.table, {
    method: "POST",
    prefer: "return=minimal",
    body: JSON.stringify([toDbRow(row, spec, currentUser())]),
  });
}

/** 覆盖写入整个 Sheet（清空该用户数据后写入） */
export async function writeSheet(
  sheetName: string,
  rows: Record<string, unknown>[]
): Promise<void> {
  const spec = SPECS[sheetName];
  if (!spec) throw new Error(`未知 Sheet: ${sheetName}`);

  const user = currentUser();
  await rest(`${spec.table}?user_id=eq.${encodeURIComponent(user)}`, {
    method: "DELETE",
    prefer: "return=minimal",
  });

  if (rows.length > 0) {
    await rest(spec.table, {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify(rows.map((r) => toDbRow(r, spec, user))),
    });
  }
}

/** 全量替换所有 Sheet 数据（用于存量数据导入，replace 模式） */
export async function replaceAllData(
  sheets: Record<string, Record<string, unknown>[]>
): Promise<string[]> {
  const replaced: string[] = [];
  for (const [name, rows] of Object.entries(sheets)) {
    if (!SPECS[name]) continue;
    await writeSheet(name, rows);
    replaced.push(name);
  }
  return replaced;
}

// ============================================================
// 写入操作 - 饮食
// ============================================================

export async function addDietRecord(record: {
  日期: string;
  记录时间: string;
  餐次: string;
  食物描述: string;
  份量估计?: string;
  "热量(kcal)": number;
  "蛋白质(g)": number;
  "碳水(g)": number;
  "脂肪(g)": number;
  备注?: string;
}): Promise<void> {
  const full: Record<string, unknown> = {
    日期: record["日期"],
    记录时间: record["记录时间"],
    餐次: record["餐次"],
    食物描述: record["食物描述"],
    份量估计: record["份量估计"] || "",
    "热量(kcal)": record["热量(kcal)"],
    "蛋白质(g)": record["蛋白质(g)"],
    "碳水(g)": record["碳水(g)"],
    "脂肪(g)": record["脂肪(g)"],
    备注: record["备注"] || "",
  };
  await appendRow(SHEETS.DIET, full);
  await recalculateDietSummary(record["日期"]);
}

async function recalculateDietSummary(date: string): Promise<void> {
  const spec = SPECS[SHEETS.DIET];
  const qs = new URLSearchParams({ select: "*", record_date: `eq.${date}` });
  const raw = await rest<Record<string, unknown>[]>(
    `${spec.table}?user_id=eq.${encodeURIComponent(currentUser())}&${qs}`
  );
  const dayRows = (Array.isArray(raw) ? raw : []).map((r) =>
    fromDbRow(r, spec)
  );

  const totalCalories = dayRows.reduce(
    (sum, r) => sum + (parseFloat(String(r["热量(kcal)"])) || 0),
    0
  );
  const totalProtein = dayRows.reduce(
    (sum, r) => sum + (parseFloat(String(r["蛋白质(g)"])) || 0),
    0
  );
  const totalCarbs = dayRows.reduce(
    (sum, r) => sum + (parseFloat(String(r["碳水(g)"])) || 0),
    0
  );
  const totalFat = dayRows.reduce(
    (sum, r) => sum + (parseFloat(String(r["脂肪(g)"])) || 0),
    0
  );

  const summary = {
    日期: date,
    总热量: Math.round(totalCalories),
    总蛋白质: Math.round(totalProtein),
    总碳水: Math.round(totalCarbs),
    总脂肪: Math.round(totalFat),
    餐次数: dayRows.length,
  };

  const sumSpec = SPECS[SHEETS.DIET_SUMMARY];
  const qs2 = new URLSearchParams({
    on_conflict: sumSpec.conflict || "user_id,record_date",
  });
  await rest(`${sumSpec.table}?${qs2}`, {
    method: "POST",
    prefer: "return=minimal,resolution=merge-duplicates",
    body: JSON.stringify([toDbRow(summary, sumSpec, currentUser())]),
  });
}

// ============================================================
// 写入操作 - 体重/体脂/睡眠（手动兜底保留）
// ============================================================

export async function upsertWeight(
  date: string,
  weight: number,
  source: string,
  note: string = ""
): Promise<void> {
  await syncRecord(SHEETS.WEIGHT, date, "体重(kg)", weight, source);
  if (note) await patchNote(SHEETS.WEIGHT, date, note);
}

export async function upsertBodyFat(
  date: string,
  bodyFat: number,
  source: string,
  note: string = ""
): Promise<void> {
  await syncRecord(SHEETS.BODY_FAT, date, "体脂率(%)", bodyFat, source);
  if (note) await patchNote(SHEETS.BODY_FAT, date, note);
}

export async function upsertSleep(
  date: string,
  hours: number,
  bedHours: number = 0,
  source: string = "手动录入",
  note: string = ""
): Promise<void> {
  const spec = SPECS[SHEETS.SLEEP];
  const payload = toDbRow(
    {
      日期: date,
      "睡眠时长(小时)": hours,
      "卧床时长(小时)": bedHours,
      数据来源: source,
      备注: note,
      同步时间: new Date().toISOString(),
    },
    spec,
    currentUser()
  );
  const qs = new URLSearchParams({
    on_conflict: spec.conflict || "user_id,record_date",
  });
  await rest(`${spec.table}?${qs}`, {
    method: "POST",
    prefer: "return=minimal,resolution=merge-duplicates",
    body: JSON.stringify([payload]),
  });
}

/** 更新指定日期行的备注 */
async function patchNote(
  sheetName: string,
  date: string,
  note: string
): Promise<void> {
  const spec = SPECS[sheetName];
  if (!spec) return;
  const qs = new URLSearchParams({
    user_id: `eq.${currentUser()}`,
    record_date: `eq.${date}`,
  });
  await rest(`${spec.table}?${qs}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: JSON.stringify({ note }),
  });
}

// ============================================================
// 写入操作 - 训练（简化版）
// ============================================================

export async function addStrengthTraining(record: {
  日期: string;
  训练类型?: string;
  "卡路里(kcal)": number;
  "疲劳度(RPE)": number;
  备注?: string;
}): Promise<void> {
  await appendRow(SHEETS.STRENGTH_TRAINING, {
    日期: record["日期"],
    训练类型: "力量训练",
    "卡路里(kcal)": record["卡路里(kcal)"],
    "疲劳度(RPE)": record["疲劳度(RPE)"],
    备注: record["备注"] || "",
  });
}

export async function addCardioTraining(record: {
  日期: string;
  训练类型?: string;
  "卡路里(kcal)": number;
  "疲劳度(RPE)": number;
  备注?: string;
}): Promise<void> {
  await appendRow(SHEETS.CARDIO_TRAINING, {
    日期: record["日期"],
    训练类型: "有氧训练",
    "卡路里(kcal)": record["卡路里(kcal)"],
    "疲劳度(RPE)": record["疲劳度(RPE)"],
    备注: record["备注"] || "",
  });
}

// ============================================================
// 目标设定
// ============================================================

export async function saveGoal(goal: {
  设定日期: string;
  "目标体重(kg)": number;
  目标日期: string;
  "起始体重(kg)": number;
  "每周减重百分比(%)": number;
  "当前周应减(kg)": number;
  "每日热量目标(kcal)": number;
  "TDEE(kcal)"?: number;
  "蛋白质基准(g/kg)"?: number;
  "自动计算热量"?: string;
}): Promise<void> {
  const spec = SPECS[SHEETS.GOAL];
  const payload = toDbRow(goal, spec, currentUser());
  const qs = new URLSearchParams({ on_conflict: spec.conflict || "user_id" });
  await rest(`${spec.table}?${qs}`, {
    method: "POST",
    prefer: "return=minimal,resolution=merge-duplicates",
    body: JSON.stringify([payload]),
  });
}

export async function recalculateWeeklyTarget(): Promise<void> {
  const goal = await getGoal();
  if (!goal) return;

  const weights = await readSheet(SHEETS.WEIGHT);
  const latestWeight =
    weights.length > 0
      ? parseFloat(String(weights[weights.length - 1]["体重(kg)"])) || 0
      : 0;

  const weeklyPct = parseFloat(String(goal["每周减重百分比(%)"])) || 0;
  const currentWeekTarget = (latestWeight * weeklyPct) / 100;

  await saveGoal({
    设定日期: String(goal["设定日期"]),
    "目标体重(kg)": parseFloat(String(goal["目标体重(kg)"])) || 0,
    目标日期: String(goal["目标日期"]),
    "起始体重(kg)": latestWeight,
    "每周减重百分比(%)": weeklyPct,
    "当前周应减(kg)": Math.round(currentWeekTarget * 100) / 100,
    "每日热量目标(kcal)": parseFloat(String(goal["每日热量目标(kcal)"])) || 2000,
    "TDEE(kcal)": parseFloat(String(goal["TDEE(kcal)"] || 2200)) || 2200,
    "蛋白质基准(g/kg)":
      parseFloat(String(goal["蛋白质基准(g/kg)"] || 1.2)) || 1.2,
    自动计算热量: String(goal["自动计算热量"] || "true"),
  });
}

// ============================================================
// 智能建议
// ============================================================

export async function addSuggestion(suggestion: {
  日期: string;
  建议类型: string;
  触发条件: string;
  建议内容: string;
  是否已读: boolean;
}): Promise<void> {
  await appendRow(SHEETS.SUGGESTIONS, suggestion);
}

// ============================================================
// 导出
// ============================================================

/** 从数据库导出为 xlsx（保持与 v2 的文件结构一致） */
export async function exportWorkbook(): Promise<Buffer> {
  const wb = XLSX.utils.book_new();
  for (const [sheetName] of Object.entries(SPECS)) {
    const rows = await readSheet(sheetName);
    const headers = HEADERS[sheetName];
    const aoa: unknown[][] = [headers];
    for (const r of rows) {
      aoa.push(headers.map((h) => r[h] ?? ""));
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheetName);
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
