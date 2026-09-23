"use client";

/**
 * 家庭成员管理（仅管理员可见）
 *
 * 密码按用户选择「明文保存」，因此这里默认打码、点「显示」才明文展示，
 * 方便管理员查看后告知家人，同时避免被旁边的人一眼看到。
 */

import { useCallback, useEffect, useState } from "react";
import { useUser, type FamilyUser } from "./UserProvider";
import { clearCredential } from "@/lib/user-store";

interface AdminUser extends FamilyUser {
  password: string;
}

const AVATARS = ["🙂", "🏃", "🏋️", "🚴", "🧘", "🏊", "⚽", "🌸", "🐱", "🐶", "👦", "👧"];

export default function FamilyManager() {
  const { current, refreshUsers } = useUser();
  const [list, setList] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ display_name: "", password: "", avatar: "" });
  const [saving, setSaving] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createDraft, setCreateDraft] = useState({
    user_id: "",
    display_name: "",
    password: "",
    avatar: "🙂",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/users?withPassword=1", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.users)) {
        setList(data.users as AdminUser[]);
      } else {
        setError(data.error || "读取成员列表失败");
      }
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function flash(text: string) {
    setNotice(text);
    setTimeout(() => setNotice(""), 2500);
  }

  async function saveEdit(userId: string) {
    setSaving(true);
    setError("");
    try {
      const body: Record<string, unknown> = { user_id: userId };
      if (draft.display_name) body.display_name = draft.display_name;
      if (draft.password) body.password = draft.password;
      if (draft.avatar) body.avatar = draft.avatar;

      const res = await fetch("/api/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "保存失败");
        return;
      }
      // 改的是自己的密码：本标签页缓存的旧密码立刻作废，
      // 否则下次接口调用会带着旧密码静默 401，报错信息还容易误导。
      if (draft.password && userId === current?.user_id) {
        clearCredential(userId);
      }

      setEditingId(null);
      await load();
      await refreshUsers();
      await flash("已保存");
    } catch {
      setError("网络错误，请重试");
    } finally {
      setSaving(false);
    }
  }

  async function create() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createDraft),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "添加失败");
        return;
      }
      setCreateDraft({ user_id: "", display_name: "", password: "", avatar: "🙂" });
      setShowCreate(false);
      await load();
      await refreshUsers();
      await flash("成员已添加");
    } catch {
      setError("网络错误，请重试");
    } finally {
      setSaving(false);
    }
  }

  async function remove(user: AdminUser) {
    if (!window.confirm(`确定删除成员「${user.display_name}」？\n\n注意：该成员的历史健康数据仍会保留在数据库中，不会被删除。`)) {
      return;
    }
    setError("");
    try {
      const res = await fetch(`/api/users?user_id=${encodeURIComponent(user.user_id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "删除失败");
        return;
      }
      await load();
      await refreshUsers();
      await flash("成员已删除");
    } catch {
      setError("网络错误，请重试");
    }
  }

  if (!current?.is_admin) return null;

  return (
    <div className="bg-white rounded-xl shadow-sm p-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">👨‍👩‍👧 家庭成员</h2>
          <p className="mt-1 text-xs text-gray-400">
            每位成员拥有独立数据。进入网页时选择成员并输入密码；同一浏览器内切换已验证成员无需重复输入。
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowCreate((v) => !v);
            setError("");
          }}
          className="shrink-0 rounded-lg bg-blue-500 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-blue-600"
        >
          {showCreate ? "取消" : "+ 添加成员"}
        </button>
      </div>

      {error && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}
      {notice && (
        <p className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">
          {notice}
        </p>
      )}

      {showCreate && (
        <div className="mb-4 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-gray-500">昵称</label>
              <input
                value={createDraft.display_name}
                onChange={(e) =>
                  setCreateDraft((d) => ({ ...d, display_name: e.target.value }))
                }
                placeholder="如：张菡"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500">
                登录名（小写字母/数字）
              </label>
              <input
                value={createDraft.user_id}
                onChange={(e) =>
                  setCreateDraft((d) => ({ ...d, user_id: e.target.value }))
                }
                placeholder="如：zhanghan"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500">密码（4-32 位）</label>
              <input
                value={createDraft.password}
                onChange={(e) =>
                  setCreateDraft((d) => ({ ...d, password: e.target.value }))
                }
                placeholder="你想设置的密码"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500">头像</label>
              <div className="mt-1 flex flex-wrap gap-1">
                {AVATARS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setCreateDraft((d) => ({ ...d, avatar: a }))}
                    className={`rounded-lg border px-2 py-1 text-base transition ${
                      createDraft.avatar === a
                        ? "border-blue-500 bg-blue-50"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={create}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? "添加中…" : "确认添加"}
          </button>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-gray-400">载入中…</p>
      ) : (
        <div className="space-y-2">
          {list.map((u) => {
            const isSelf = u.user_id === current.user_id;
            const isEditing = editingId === u.user_id;
            return (
              <div
                key={u.user_id}
                className="rounded-lg border border-gray-200 p-3"
              >
                <div className="flex items-center gap-3">
                  <span className="text-xl">{u.avatar || "🙂"}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-gray-900">
                        {u.display_name}
                      </span>
                      {u.is_admin && (
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-600">
                          管理员
                        </span>
                      )}
                      {isSelf && (
                        <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500">
                          你
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-400">
                      <span className="font-mono">{u.user_id}</span>
                      <span>·</span>
                      <span className="font-mono">
                        {revealed[u.user_id] ? u.password : "••••••"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setRevealed((r) => ({ ...r, [u.user_id]: !r[u.user_id] }))
                        }
                        className="text-blue-500 hover:underline"
                      >
                        {revealed[u.user_id] ? "隐藏" : "显示"}
                      </button>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null);
                          return;
                        }
                        setEditingId(u.user_id);
                        setDraft({
                          display_name: u.display_name,
                          password: "",
                          avatar: u.avatar || "🙂",
                        });
                        setError("");
                      }}
                      className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-600 transition hover:bg-gray-50"
                    >
                      {isEditing ? "收起" : "修改"}
                    </button>
                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => remove(u)}
                        className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs text-red-600 transition hover:bg-red-50"
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>

                {isEditing && (
                  <div className="mt-3 space-y-3 border-t border-gray-100 pt-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs text-gray-500">昵称</label>
                        <input
                          value={draft.display_name}
                          onChange={(e) =>
                            setDraft((d) => ({ ...d, display_name: e.target.value }))
                          }
                          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-500">
                          新密码（留空则不修改）
                        </label>
                        <input
                          value={draft.password}
                          onChange={(e) =>
                            setDraft((d) => ({ ...d, password: e.target.value }))
                          }
                          placeholder="留空保持不变"
                          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500">头像</label>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {AVATARS.map((a) => (
                          <button
                            key={a}
                            type="button"
                            onClick={() => setDraft((d) => ({ ...d, avatar: a }))}
                            className={`rounded-lg border px-2 py-1 text-base transition ${
                              draft.avatar === a
                                ? "border-blue-500 bg-blue-50"
                                : "border-gray-200 hover:border-gray-300"
                            }`}
                          >
                            {a}
                          </button>
                        ))}
                      </div>
                    </div>
                    {isSelf && draft.password && (
                      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                        你正在修改自己的密码。保存后当前凭据会立即失效，需要重新输入新密码才能继续。
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => saveEdit(u.user_id)}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
                    >
                      {saving ? "保存中…" : "保存修改"}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
