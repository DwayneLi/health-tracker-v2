"use client";

import { useState } from "react";
import { useUser } from "./UserProvider";

export default function RoleSwitcher() {
  const { users, current, switchTo } = useUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function choose(userId: string) {
    setBusy(true);
    setError(false);
    try {
      await switchTo(userId);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <select
        aria-label="当前家庭成员"
        className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm"
        disabled={busy}
        value={current?.user_id}
        onChange={(event) => void choose(event.target.value)}
      >
        {users.map((user) => <option key={user.user_id} value={user.user_id}>{user.display_name}</option>)}
      </select>
      {error && <p role="alert" className="absolute top-full mt-1 whitespace-nowrap bg-white p-2 text-xs text-red-700">切换失败，请重试。</p>}
    </div>
  );
}
