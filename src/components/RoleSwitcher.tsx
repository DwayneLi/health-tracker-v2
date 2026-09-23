"use client";

/**
 * 角色切换器（导航栏左上角）
 *
 * 交互：
 *   - 点开列出全部成员，当前角色打「当前」标记
 *   - 切到本标签页已验证过的成员：直接切换，不再问密码
 *   - 切到没验证过的成员：就地展开密码输入框
 *
 * 切换成功后不需要手动刷新——AppShell 的 key 随角色变化，
 * 子树会重新挂载并按新身份取数。
 */

import { useEffect, useRef, useState } from "react";
import { useUser } from "./UserProvider";
import { verifiedUserIds } from "@/lib/user-store";

export default function RoleSwitcher() {
  const { users, current, switchTo, signOut } = useUser();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [pass, setPass] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState<string[]>([]);
  const boxRef = useRef<HTMLDivElement>(null);

  // 每次打开时刷新「本标签页已验证过的成员」列表
  useEffect(() => {
    if (open) setVerified(verifiedUserIds());
  }, [open]);

  // 点击外部收起
  useEffect(() => {
    function onDocDown(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPending(null);
        setPass("");
        setError("");
      }
    }
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  function reset() {
    setPending(null);
    setPass("");
    setError("");
  }

  async function pick(userId: string) {
    if (userId === current?.user_id) {
      setOpen(false);
      return;
    }
    setBusy(true);
    const res = await switchTo(userId);
    setBusy(false);

    if (res.ok) {
      setOpen(false);
      reset();
      return;
    }
    // 需要密码（或缓存密码已失效）→ 就地展开输入框
    setPending(userId);
    setError(res.error || "");
  }

  async function submitPass(e: React.FormEvent) {
    e.preventDefault();
    if (!pending) return;
    setBusy(true);
    const res = await switchTo(pending, pass);
    setBusy(false);

    if (!res.ok) {
      setError(res.error || "密码不正确");
      setPass("");
      return;
    }
    setOpen(false);
    reset();
  }

  const pendingName =
    users.find((u) => u.user_id === pending)?.display_name || pending;

  return (
    <div className="relative shrink-0" ref={boxRef}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          reset();
        }}
        title="切换当前成员"
        className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm transition hover:border-gray-300"
      >
        <span className="text-base leading-none">{current?.avatar || "🙂"}</span>
        <span className="max-w-[5.5rem] truncate font-medium text-gray-800">
          {current?.display_name || "选择成员"}
        </span>
        <span className="text-[10px] text-gray-400">▼</span>
      </button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-60 rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg">
          {pending ? (
            <form onSubmit={submitPass} className="space-y-2 p-1.5">
              <p className="text-xs text-gray-500">
                切换到「{pendingName}」，请输入密码
              </p>
              <input
                type="password"
                autoFocus
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                placeholder="密码"
                className="w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
              {error && <p className="text-xs text-red-600">{error}</p>}
              <div className="flex gap-1.5">
                <button
                  type="submit"
                  disabled={busy || !pass}
                  className="flex-1 rounded-lg bg-blue-600 px-2 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? "验证中…" : "确定切换"}
                </button>
                <button
                  type="button"
                  onClick={reset}
                  className="rounded-lg border border-gray-200 px-2 py-1.5 text-xs text-gray-600 transition hover:bg-gray-50"
                >
                  返回
                </button>
              </div>
            </form>
          ) : (
            <>
              {users.map((u) => {
                const isCurrent = u.user_id === current?.user_id;
                return (
                  <button
                    key={u.user_id}
                    type="button"
                    disabled={busy}
                    onClick={() => pick(u.user_id)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition hover:bg-gray-50 disabled:opacity-60"
                  >
                    <span className="text-base leading-none">
                      {u.avatar || "🙂"}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-gray-800">
                      {u.display_name}
                    </span>
                    {isCurrent ? (
                      <span className="shrink-0 text-[11px] text-blue-600">
                        当前
                      </span>
                    ) : verified.includes(u.user_id) ? (
                      <span className="shrink-0 text-[11px] text-gray-300">
                        已验证
                      </span>
                    ) : null}
                  </button>
                );
              })}

              <div className="my-1 border-t border-gray-100" />
              <a
                href="/settings"
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-gray-600 transition hover:bg-gray-50"
              >
                <span className="text-base leading-none">⚙️</span>
                管理家庭成员
              </a>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void signOut();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-gray-600 transition hover:bg-gray-50"
              >
                <span className="text-base leading-none">🚪</span>
                退出（重新验证）
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
