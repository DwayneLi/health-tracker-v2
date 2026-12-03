"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { FAMILY_MEMBERS, type FamilyMember } from "@/lib/users";

type UserContextValue = {
  users: typeof FAMILY_MEMBERS;
  current: FamilyMember | null;
  ready: boolean;
  needAuth: boolean;
  switchTo: (userId: string) => Promise<void>;
};

const UserContext = createContext<UserContextValue | null>(null);

export function useUser() {
  const value = useContext(UserContext);
  if (!value) throw new Error("useUser 必须在 UserProvider 内部使用");
  return value;
}

export default function UserProvider({ children }: { children: React.ReactNode }) {
  const [current, setCurrent] = useState<FamilyMember | null>(null);
  const [ready, setReady] = useState(false);
  const memberRef = useRef<FamilyMember | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const originalFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, window.location.href);
      const member = memberRef.current;
      if (!member || url.origin !== window.location.origin ||
          !url.pathname.startsWith("/api/") || url.pathname === "/api/login" ||
          url.pathname === "/api/whoami") {
        return originalFetch(input, init);
      }

      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set("x-health-page-member", member.user_id);
      const response = await originalFetch(input, { ...init, headers });
      if (response.status === 409) window.location.reload();
      return response;
    };

    originalFetch("/api/whoami", { cache: "no-store", signal: controller.signal })
      .then(async (response) => (response.ok ? (await response.json()).user : null))
      .then((user) => {
        if (!controller.signal.aborted) {
          memberRef.current = user;
          setCurrent(user);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setReady(true);
      });
    return () => {
      controller.abort();
      window.fetch = originalFetch;
    };
  }, []);

  async function switchTo(userId: string) {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: userId }),
    });
    if (!response.ok) throw new Error("无法切换成员，请重试");
    const { user } = await response.json();
    memberRef.current = user;
    setCurrent(user);
  }

  return (
    <UserContext.Provider value={{ users: FAMILY_MEMBERS, current, ready, needAuth: !current, switchTo }}>
      {children}
    </UserContext.Provider>
  );
}
