"use client";

/**
 * 身份验证界面：选择成员 → 输入密码
 *
 * 两处复用：
 *   - /login 页面（服务端中间件把未登录的访问重定向到这里）
 *   - AppShell（已登录但凭据失效时原地切回，例如管理员改了密码）
 */

import { useEffect, useState } from "react";
import { useUser } from "./UserProvider";
import { getCurrentUserId } from "@/lib/user-store";

export default function UserGate({ hint }: { hint?: string }) {
  const { users, switchTo } = useUser();
  const [selected, setSelected] = useState("");
  const [pass, setPass] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // 默认选中上次使用的角色，省去每次重新挑人
  useEffect(() => {
    if (selected || users.length === 0) return;
    const last = getCurrentUserId();
    setSelected(users.some((u) => u.user_id === last) ? last : users[0].user_id);
  }, [users, selected]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) {
      setError("请先选择成员");
      return;
    }
    setLoading(true);
    setError("");

    const res = await switchTo(selected, pass);
    setLoading(false);

    if (!res.ok) {
      setError(res.error || "密码不正确");
      setPass("");
      return;
    }

    // 重新加载，让各页面按新身份重新取数。
    // 从 /login 进来时改跳首页，避免又落回登录页。
    if (window.location.pathname === "/login") window.location.href = "/";
    else window.location.reload();
  }

  return (
    <div className="flex items-center justify-center px-4 py-16">
      <div className="w-full max-w-md">
        <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <h1 className="text-center text-xl font-semibold text-gray-900">
            健康追踪
          </h1>
          <p className="mt-1 text-center text-sm text-gray-500">
            {hint || "选择你是谁，再输入密码"}
          </p>

          {users.length === 0 ? (
            <p className="mt-6 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700">
              还没有任何家庭成员。请用管理员账号进入后，在「设置」页添加成员。
            </p>
          ) : (
            <>
              <div className="mt-6 grid grid-cols-2 gap-2">
                {users.map((u) => {
                  const active = selected === u.user_id;
                  return (
                    <button
                      key={u.user_id}
                      type="button"
                      onClick={() => {
                        setSelected(u.user_id);
                        setError("");
                      }}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-3 text-left transition ${
                        active
                          ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500"
                          : "border-gray-200 hover:border-gray-300"
                      }`}
                    >
                      <span className="text-xl">{u.avatar || "🙂"}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-gray-900">
                          {u.display_name}
                        </span>
                        {u.is_admin && (
                          <span className="text-[11px] text-gray-400">
                            管理员
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              <form onSubmit={submit} className="mt-5 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700">
                    密码
                  </label>
                  <input
                    type="password"
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                    autoComplete="current-password"
                    autoFocus
                    placeholder="请输入该成员的密码"
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                {error && (
                  <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading || !selected}
                  className="w-full rounded-lg bg-blue-600 px-4 py-2.5 font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {loading ? "验证中…" : "进入"}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-gray-400">
          验证一次后，关闭浏览器前无需重复输入
        </p>
      </div>
    </div>
  );
}
