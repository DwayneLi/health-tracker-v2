"use client";

import { useEffect, useState, useMemo } from "react";

export default function SettingsPage() {
  const [goal, setGoal] = useState({
    targetWeight: "",
    weeklyPct: "0.5",
    dailyCalories: "1500",
    tdee: "2200",
    autoCalc: true,
    proteinPerKg: "1.2",
  });
  const [currentWeight, setCurrentWeight] = useState(0);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/data?type=goal").then((r) => r.json()),
      fetch("/api/data?type=weight&days=1").then((r) => r.json()),
    ])
      .then(([d, w]) => {
        if (d.goal) {
          setGoal({
            targetWeight: String(d.goal["目标体重(kg)"] || ""),
            weeklyPct: String(d.goal["每周减重百分比(%)"] || "0.5"),
            dailyCalories: String(d.goal["每日热量目标(kcal)"] || "2000"),
            tdee: String(d.goal["TDEE(kcal)"] || "2200"),
            autoCalc: String(d.goal["自动计算热量"] || "true") === "true",
            proteinPerKg: String(d.goal["蛋白质基准(g/kg)"] || "1.2"),
          });
        } else {
          setGoal({
            targetWeight: "75", weeklyPct: "0.75", dailyCalories: "1500",
            tdee: "2200", autoCalc: true, proteinPerKg: "1.2",
          });
        }
        const ws = w.weights || [];
        setCurrentWeight(ws.length > 0 ? ws[ws.length - 1].weight : 0);
      })
      .catch(console.error);
  }, []);

  // 自动计算的每日热量（仅在 autoCalc 开启时使用）
  const derivedCalories = useMemo(() => {
    const w = currentWeight || parseFloat(goal.targetWeight) || 75;
    const pct = parseFloat(goal.weeklyPct) || 0;
    const t = parseFloat(goal.tdee) || 2200;
    const deficit = Math.round(w * pct / 100 * 7700 / 7);
    return Math.max(800, t - deficit);
  }, [currentWeight, goal.targetWeight, goal.weeklyPct, goal.tdee]);

  // 当前实际使用的每日热量值
  const effectiveCalories = goal.autoCalc ? String(derivedCalories) : goal.dailyCalories;

  const updateGoal = (field: string, value: string | boolean) => {
    setGoal((prev) => {
      const next = { ...prev, [field]: value };
      // 切换自动计算开启时，同步计算值
      if (field === "autoCalc" && value === true) {
        const w = currentWeight || parseFloat(next.targetWeight) || 75;
        const pct = parseFloat(next.weeklyPct) || 0;
        const t = parseFloat(next.tdee) || 2200;
        const deficit = Math.round(w * pct / 100 * 7700 / 7);
        next.dailyCalories = String(Math.max(800, t - deficit));
      }
      return next;
    });
  };

  const handleSave = async () => {
    try {
      const resp = await fetch("/api/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_goal",
          targetWeight: parseFloat(goal.targetWeight) || 75,
          weeklyPct: parseFloat(goal.weeklyPct) || 0.75,
          dailyCalories: parseInt(effectiveCalories) || 1500,
          tdee: parseInt(goal.tdee) || 2200,
          proteinPerKg: parseFloat(goal.proteinPerKg) || 1.2,
          autoCalc: String(goal.autoCalc),
        }),
      });
      if (resp.ok) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
    } catch (e) {
      console.error("Save goal failed", e);
    }
  };

  const deficit = useMemo(() => {
    const t = parseFloat(goal.tdee) || 2200;
    const c = parseInt(effectiveCalories) || 1500;
    return t - c;
  }, [goal.tdee, effectiveCalories]);

  return (
    <div className="min-h-screen">
      <main className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        <h1 className="text-lg font-bold">⚙️ 设置</h1>

        {/* 第一阶段：仅体重，避免其他健康查询阻断同步 */}
        <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="font-medium mb-3">📲 Apple Health · 仅体重同步</h2>
          <p className="text-sm text-gray-600 mb-4">
            复制现有快捷指令，命名「健康同步｜仅体重」。删除睡眠、体脂和活动能量的查询、计算及发送字段；只申请体重读取权限。
          </p>
          <ol className="text-sm text-gray-600 space-y-3 list-decimal list-inside">
            <li>查找「体重」健康样本，按开始日期从新到旧排序，限制 1 条。没有样本时提醒并停止。</li>
            <li>从同一条样本取数值和开始日期；转换为 kg，值使用数字，不带单位文字。</li>
            <li>使用家庭服务器地址，并在快捷指令中固定填写 x-health-member（admin 为跳哥，family 为太太）。日期使用样本日期；按下表选择请求结构，两种格式不可混用。</li>
            <li>本轮仅离线验收，不向线上发送数据，暂不启用自动化。后续在隔离测试环境用合成样本检查成功数量和体重页面，不能只看 HTTP 200。</li>
          </ol>
          <div className="overflow-x-auto my-4">
            <table className="w-full text-sm text-left">
              <thead className="border-b text-gray-500">
                <tr><th className="py-2 pr-3">接口路径</th><th className="py-2 pr-3">请求字段</th><th className="py-2">成功条件</th></tr>
              </thead>
              <tbody className="text-gray-600">
                <tr className="border-b">
                  <td className="py-2 pr-3"><code>/api/import</code></td>
                  <td className="py-2 pr-3">mode=merge；weight 列表：start 为带时区的 ISO 时间，value 为 kg 数字</td>
                  <td className="py-2">status=ok 且 synced.weight=1</td>
                </tr>
                <tr>
                  <td className="py-2 pr-3"><code>/api/sync</code></td>
                  <td className="py-2 pr-3">records 列表：type=weight、value、unit=kg、date 为上海时区 yyyy-MM-dd、source=Apple Health</td>
                  <td className="py-2">status=ok；synced 仅一条 weight，failed 为空</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-sm text-amber-800 bg-amber-50 rounded-lg p-4">
            当前暂缓睡眠同步，体脂与活动能量也不加入本轮。旧 iCloud 指令与仓库中的 .shortcut 描述文件尚未验证为仅体重版本，请按搭建指南手动修改。手机端完成核对后再配置自动化；同日旧样本重发会覆盖现有值。
          </p>
        </div>

        {/* 目标设定 */}
        <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="font-medium mb-4">🎯 减重目标</h2>

          <div className="space-y-4">
            {/* 目标体重 */}
            <div>
              <label className="block text-sm text-gray-500 mb-1">
                目标体重 (kg)
              </label>
              <input
                type="number"
                value={goal.targetWeight}
                onChange={(e) => updateGoal("targetWeight", e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="75"
              />
              <p className="text-xs text-gray-400 mt-1">当前体重参考：{currentWeight ? `${currentWeight} kg` : "暂无数据"}</p>
            </div>

            {/* 每周减重百分比 */}
            <div>
              <label className="block text-sm text-gray-500 mb-1">
                每周减重百分比 (%)
              </label>
              <input
                type="number"
                step="0.1"
                value={goal.weeklyPct}
                onChange={(e) => updateGoal("weeklyPct", e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="0.75"
              />
              <p className="text-xs text-gray-400 mt-1">
                建议 0.5-1.0%。体重 75kg 时 0.75% = 每周减 0.56kg
              </p>
            </div>

            {/* TDEE */}
            <div>
              <label className="block text-sm text-gray-500 mb-1">
                TDEE — 每日总消耗 (kcal)
              </label>
              <input
                type="number"
                value={goal.tdee}
                onChange={(e) => updateGoal("tdee", e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="2200"
              />
              <p className="text-xs text-gray-400 mt-1">
                基础代谢 + 日常活动 + 运动的每日总消耗。久坐约 2000 · 轻度活动约 2200 · 活跃约 2500+
              </p>
            </div>

            {/* 自动计算开关 */}
            <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
              <button
                onClick={() => updateGoal("autoCalc", !goal.autoCalc)}
                className={`relative w-11 h-6 rounded-full transition-colors ${
                  goal.autoCalc ? "bg-blue-500" : "bg-gray-300"
                }`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    goal.autoCalc ? "translate-x-5.5" : "translate-x-0.5"
                  }`}
                />
              </button>
              <div>
                <span className="text-sm font-medium">自动计算每日热量</span>
                <p className="text-xs text-gray-400">
                  开启后每日目标 = TDEE − 减重缺口，自动联动
                </p>
              </div>
            </div>

            {/* 每日热量目标 */}
            <div>
              <label className="block text-sm text-gray-500 mb-1">
                每日热量目标 (kcal)
              </label>
              {goal.autoCalc ? (
                <div>
                  <input
                    type="number"
                    value={derivedCalories}
                    disabled
                    className="w-full px-3 py-2 border rounded-lg bg-gray-100 text-gray-500 cursor-not-allowed"
                  />
                  <p className="text-xs text-blue-500 mt-1">
                    🔒 自动计算：{goal.tdee || "2200"} (TDEE) − {deficit} (缺口) = {derivedCalories} kcal
                    （每 kg 脂肪 ≈ 7700 kcal）
                  </p>
                </div>
              ) : (
                <div>
                  <input
                    type="number"
                    value={goal.dailyCalories}
                    onChange={(e) => updateGoal("dailyCalories", e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="1500"
                  />
                  <p className="text-xs text-gray-400 mt-1">
                    手动设置。参考缺口：TDEE {goal.tdee || "2200"} − 目标 = 建议约 {derivedCalories} kcal
                  </p>
                </div>
              )}
            </div>

            {/* 蛋白质基准 */}
            <div>
              <label className="block text-sm text-gray-500 mb-1">
                蛋白质基准 (g/kg)
              </label>
              <input
                type="number"
                step="0.1"
                value={goal.proteinPerKg}
                onChange={(e) => updateGoal("proteinPerKg", e.target.value)}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="1.2"
              />
              <p className="text-xs text-gray-400 mt-1">
                久坐 1.2 · 运动日 1.6 · 增肌 1.8-2.0。当前体重 {currentWeight || "--"} kg 时蛋白质目标 ≈{" "}
                {currentWeight > 0
                  ? `${Math.round(currentWeight * (parseFloat(goal.proteinPerKg) || 1.2))} g/天`
                  : "--"}
              </p>
            </div>

            <button
              onClick={handleSave}
              className={`px-6 py-2 rounded-lg text-white font-medium transition-colors ${
                saved
                  ? "bg-green-500"
                  : "bg-blue-500 hover:bg-blue-600"
              }`}
            >
              {saved ? "✅ 已保存" : "保存设置"}
            </button>
          </div>
        </div>

        {/* 数据导出 */}
        <div className="bg-white rounded-xl shadow-sm p-6">
          <h2 className="font-medium mb-4">💾 数据导出</h2>
          <a
            href="/api/export"
            className="inline-block px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg text-sm"
          >
            导出 Excel
          </a>
          <p className="text-xs text-gray-400 mt-2">
            导出包含所有健康数据的 Excel 文件，含体重、体脂、饮食、睡眠、活动卡路里、训练等全部 Sheet
          </p>
        </div>

      </main>
    </div>
  );
}
