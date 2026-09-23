/**
 * 历史数据迁移脚本：本地 health_data.xlsx → CloudBase PostgreSQL
 *
 * 用法（在项目根目录）：
 *   CLOUDBASE_APIKEY=<key> node scripts/migrate-to-pg.mjs [--user admin] [--file data/health_data.xlsx]
 *
 * 特性：
 *   - 幂等：日期类表用 upsert（冲突键 user_id,record_date），可重复执行
 *   - 明细类表（饮食/训练/建议）先清空该用户数据再写入，避免重复堆积
 *   - 迁移后自动核对各表行数
 */

import * as XLSX from "xlsx";
import fs from "fs";
import path from "path";

// ---------- 配置 ----------
const args = process.argv.slice(2);
function argOf(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const ENV_ID = process.env.CLOUDBASE_ENV_ID || "tgserver-d2g8b8pya55f47668";
const API_KEY = process.env.CLOUDBASE_APIKEY || "";
const USER = argOf("user", "admin");
const FILE = argOf("file", "data/health_data.xlsx");
const BASE = `https://${ENV_ID}.api.tcloudbasegateway.com/v1/rdb/rest`;

if (!API_KEY) {
  console.error("❌ 缺少 CLOUDBASE_APIKEY");
  process.exit(1);
}

// ---------- Sheet ↔ 表映射（与 src/lib/excel.ts 保持一致）----------
const SPECS = {
  体重记录: {
    table: "weight_records",
    conflict: "user_id,record_date",
    cols: {
      日期: ["record_date", "date"],
      "体重(kg)": ["weight_kg", "numeric"],
      数据来源: ["source", "text"],
      备注: ["note", "text"],
      同步时间: ["synced_at", "ts"],
    },
  },
  体脂率记录: {
    table: "body_fat_records",
    conflict: "user_id,record_date",
    cols: {
      日期: ["record_date", "date"],
      "体脂率(%)": ["body_fat_pct", "numeric"],
      数据来源: ["source", "text"],
      备注: ["note", "text"],
      同步时间: ["synced_at", "ts"],
    },
  },
  饮食记录: {
    table: "diet_records",
    conflict: null,
    cols: {
      日期: ["record_date", "date"],
      记录时间: ["recorded_at", "text"],
      餐次: ["meal", "text"],
      食物描述: ["food_desc", "text"],
      份量估计: ["portion", "text"],
      "热量(kcal)": ["calories", "numeric"],
      "蛋白质(g)": ["protein_g", "numeric"],
      "碳水(g)": ["carbs_g", "numeric"],
      "脂肪(g)": ["fat_g", "numeric"],
      备注: ["note", "text"],
    },
  },
  饮食汇总: {
    table: "diet_summaries",
    conflict: "user_id,record_date",
    cols: {
      日期: ["record_date", "date"],
      总热量: ["total_calories", "numeric"],
      总蛋白质: ["total_protein_g", "numeric"],
      总碳水: ["total_carbs_g", "numeric"],
      总脂肪: ["total_fat_g", "numeric"],
      餐次数: ["meal_count", "int"],
    },
  },
  睡眠记录: {
    table: "sleep_records",
    conflict: "user_id,record_date",
    cols: {
      日期: ["record_date", "date"],
      "睡眠时长(小时)": ["sleep_hours", "numeric"],
      "卧床时长(小时)": ["bed_hours", "numeric"],
      数据来源: ["source", "text"],
      备注: ["note", "text"],
      同步时间: ["synced_at", "ts"],
    },
  },
  活动卡路里: {
    table: "active_energy_records",
    conflict: "user_id,record_date",
    cols: {
      日期: ["record_date", "date"],
      "活动卡路里(kcal)": ["active_kcal", "numeric"],
      数据来源: ["source", "text"],
      同步时间: ["synced_at", "ts"],
    },
  },
  力量训练: {
    table: "strength_trainings",
    conflict: null,
    cols: {
      日期: ["record_date", "date"],
      训练类型: ["training_type", "text"],
      "卡路里(kcal)": ["calories", "numeric"],
      "疲劳度(RPE)": ["rpe", "numeric"],
      备注: ["note", "text"],
    },
  },
  有氧训练: {
    table: "cardio_trainings",
    conflict: null,
    cols: {
      日期: ["record_date", "date"],
      训练类型: ["training_type", "text"],
      "卡路里(kcal)": ["calories", "numeric"],
      "疲劳度(RPE)": ["rpe", "numeric"],
      备注: ["note", "text"],
    },
  },
  训练记录: {
    table: "training_records_v1",
    conflict: null,
    cols: {
      日期: ["record_date", "date"],
      训练标题: ["title", "text"],
      训练部位: ["body_part", "text"],
      动作名称: ["exercise", "text"],
      组数: ["sets", "int"],
      每组详情: ["set_detail", "text"],
      "总容量(kg)": ["total_volume", "numeric"],
      "疲劳度(RPE)": ["rpe", "numeric"],
      训练开始: ["started_at", "text"],
      训练结束: ["ended_at", "text"],
      来源: ["source", "text"],
    },
  },
  目标设定: {
    table: "goals",
    conflict: "user_id",
    cols: {
      设定日期: ["set_date", "date"],
      "目标体重(kg)": ["target_weight_kg", "numeric"],
      目标日期: ["target_date", "date"],
      "起始体重(kg)": ["start_weight_kg", "numeric"],
      "每周减重百分比(%)": ["weekly_pct", "numeric"],
      "当前周应减(kg)": ["current_week_target_kg", "numeric"],
      "每日热量目标(kcal)": ["daily_calorie_target", "numeric"],
      "TDEE(kcal)": ["tdee", "numeric"],
      "蛋白质基准(g/kg)": ["protein_per_kg", "numeric"],
      自动计算热量: ["auto_calculate", "text"],
    },
  },
  智能建议日志: {
    table: "suggestions",
    conflict: null,
    cols: {
      日期: ["record_date", "date"],
      建议类型: ["suggestion_type", "text"],
      触发条件: ["trigger_condition", "text"],
      建议内容: ["content", "text"],
      是否已读: ["is_read", "bool"],
    },
  },
};

// ---------- 值转换 ----------
function toValue(v, type) {
  const empty = v === undefined || v === null || v === "";
  if (empty) {
    if (type === "text") return "";
    if (type === "bool") return false;
    return null;
  }
  if (type === "numeric" || type === "int") {
    const n = typeof v === "number" ? v : parseFloat(String(v));
    if (isNaN(n)) return null;
    return type === "int" ? Math.round(n) : n;
  }
  if (type === "date") {
    // 兼容 Date 对象 / 各种字符串
    if (v instanceof Date) {
      const y = v.getUTCFullYear();
      const m = String(v.getUTCMonth() + 1).padStart(2, "0");
      const d = String(v.getUTCDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    const s = String(v).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) {
      const [y, m, d] = s.split("/");
      return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    }
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
    return null;
  }
  if (type === "bool") {
    return v === true || v === "true" || v === "是" || v === 1 || v === "1";
  }
  return String(v);
}

function toDbRow(row, spec, userId) {
  const out = { user_id: userId };
  for (const [cn, [col, type]] of Object.entries(spec.cols)) {
    if (Object.prototype.hasOwnProperty.call(row, cn)) {
      out[col] = toValue(row[cn], type);
    }
  }
  return out;
}

// ---------- HTTP ----------
async function rest(pathStr, init = {}) {
  const res = await fetch(`${BASE}/${pathStr}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`[${res.status}] ${pathStr} :: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

async function countRows(table) {
  const rows = await rest(
    `${table}?user_id=eq.${encodeURIComponent(USER)}&select=user_id&limit=20000`
  );
  return Array.isArray(rows) ? rows.length : 0;
}

// ---------- 主流程 ----------
async function main() {
  console.log("=".repeat(60));
  console.log("健康数据迁移：Excel → CloudBase PostgreSQL");
  console.log("=".repeat(60));
  console.log(`数据文件 : ${FILE}`);
  console.log(`目标用户 : ${USER}`);
  console.log(`环境     : ${ENV_ID}`);
  console.log("");

  const abs = path.resolve(FILE);
  if (!fs.existsSync(abs)) {
    console.error(`❌ 文件不存在: ${abs}`);
    process.exit(1);
  }

  const wb = XLSX.read(fs.readFileSync(abs), { type: "buffer", cellDates: true });
  console.log(`📄 Excel 中的 Sheet: ${wb.SheetNames.join(", ")}`);
  console.log("");

  const summary = [];

  for (const [sheetName, spec] of Object.entries(SPECS)) {
    const ws = wb.Sheets[sheetName];
    if (!ws) {
      console.log(`⏭  ${sheetName.padEnd(8)} → 源文件中不存在，跳过`);
      continue;
    }
    const raw = XLSX.utils.sheet_to_json(ws, { defval: "" });
    if (raw.length === 0) {
      console.log(`⏭  ${sheetName.padEnd(8)} → 无数据，跳过`);
      continue;
    }

    const rows = raw
      .map((r) => toDbRow(r, spec, USER))
      .filter((r) => {
        // 过滤掉没有任何有效数据的空行（必须有日期或至少一个非空业务字段）
        const keys = Object.keys(r).filter((k) => k !== "user_id");
        return keys.some((k) => r[k] !== null && r[k] !== "" && r[k] !== undefined);
      });

    if (rows.length === 0) {
      console.log(`⏭  ${sheetName.padEnd(8)} → 有效行为 0，跳过`);
      continue;
    }

    // 明细表先清空，避免重复堆积
    if (!spec.conflict) {
      await rest(`${spec.table}?user_id=eq.${encodeURIComponent(USER)}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
    }

    // 分批写入（每批 200 行）
    const BATCH = 200;
    let written = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      if (spec.conflict) {
        await rest(`${spec.table}?on_conflict=${spec.conflict}`, {
          method: "POST",
          headers: {
            Prefer: "return=minimal,resolution=merge-duplicates",
          },
          body: JSON.stringify(chunk),
        });
      } else {
        await rest(spec.table, {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify(chunk),
        });
      }
      written += chunk.length;
    }

    const after = await countRows(spec.table);
    summary.push({ sheetName, table: spec.table, written, after });
    console.log(
      `✅ ${sheetName.padEnd(8)} → ${spec.table.padEnd(22)} 写入 ${String(
        written
      ).padStart(4)} 行（库中现有 ${after} 行）`
    );
  }

  console.log("");
  console.log("=".repeat(60));
  console.log("迁移完成，核对结果：");
  console.log("=".repeat(60));
  console.table(summary);

  const total = summary.reduce((s, x) => s + x.written, 0);
  console.log(`\n总计写入 ${total} 行数据到 PostgreSQL。`);
}

main().catch((err) => {
  console.error("\n❌ 迁移失败:", err.message);
  process.exit(1);
});
