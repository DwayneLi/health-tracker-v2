"use client";

import { useState } from "react";
import { useUser } from "./UserProvider";

export default function UserGate() {
  const { users, switchTo } = useUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function choose(userId: string) {
    setBusy(true);
    setError(false);
    try {
      await switchTo(userId);
      if (window.location.pathname === "/login") window.location.replace("/");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-md px-4 py-16">
      <div className="rounded-2xl border border-gray-200 bg-white p-6">
        <h1 className="mb-4 text-lg font-semibold">选择家庭成员</h1>
        <div className="grid grid-cols-2 gap-3">
          {users.map((user) => (
            <button
              key={user.user_id}
              type="button"
              disabled={busy}
              onClick={() => void choose(user.user_id)}
              className="rounded-lg border border-gray-300 px-4 py-3 hover:border-blue-500 disabled:opacity-60"
            >
              {user.display_name}
            </button>
          ))}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-700">选择失败，请重试。</p>}
      </div>
    </section>
  );
}
