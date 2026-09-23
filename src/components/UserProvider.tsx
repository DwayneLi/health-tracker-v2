"use client";

/**
 * 全局角色状态
 *
 * 负责三件事：
 *   1. 维护家庭成员列表与「当前是谁」
 *   2. 切换角色（必要时触发密码验证）
 *   3. 监听 401 —— 凭据失效时把界面切回验证态，而不是让页面白屏
 *
 * 「当前是谁」存 localStorage 做跨会话记忆；密码只在当前标签页内缓存
 * （sessionStorage），见 lib/user-store.ts 的说明。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  clearCredential,
  getCredential,
  getCurrentUserId,
  postLogin,
  postLogout,
  saveCredential,
  setCurrentUserId,
} from "@/lib/user-store";

export interface FamilyUser {
  user_id: string;
  display_name: string;
  avatar: string;
  is_admin: boolean;
  sort_order: number;
}

export interface SwitchResult {
  ok: boolean;
  error?: string;
  /** true 表示需要用户输入密码 */
  needPassword?: boolean;
}

interface UserContextValue {
  /** 全部家庭成员 */
  users: FamilyUser[];
  /** 当前角色 */
  current: FamilyUser | null;
  /** 初始化是否完成 */
  ready: boolean;
  /** 是否需要输入密码才能进入 */
  needAuth: boolean;
  /** 切换角色；不传密码时先尝试本标签页缓存的密码 */
  switchTo: (userId: string, password?: string) => Promise<SwitchResult>;
  /** 重新拉取成员列表 */
  refreshUsers: () => Promise<void>;
  /** 主动要求重新验证（如管理员改了密码后） */
  requireAuth: () => void;
  /** 登出 */
  signOut: () => Promise<void>;
}

const UserContext = createContext<UserContextValue | null>(null);

export function useUser(): UserContextValue {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error("useUser 必须在 UserProvider 内部使用");
  return ctx;
}

export default function UserProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [users, setUsers] = useState<FamilyUser[]>([]);
  const [current, setCurrent] = useState<FamilyUser | null>(null);
  const [ready, setReady] = useState(false);
  const [needAuth, setNeedAuth] = useState(false);

  const refreshUsers = useCallback(async () => {
    try {
      const res = await fetch("/api/users", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data?.users)) setUsers(data.users as FamilyUser[]);
    } catch {
      /* 网络异常时保留已有列表，不打断使用 */
    }
  }, []);

  /** 用现有凭据探测服务端身份 */
  const probe = useCallback(async (): Promise<FamilyUser | null> => {
    try {
      const res = await fetch("/api/whoami", { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      return (data?.user as FamilyUser) || null;
    } catch {
      return null;
    }
  }, []);

  // 初始化：拉成员 → 探测身份 → 决定是否需要输密码
  useEffect(() => {
    let alive = true;
    (async () => {
      await refreshUsers();
      const who = await probe();
      if (!alive) return;

      if (who) {
        // 服务端已认可（Cookie 仍在）——刷新页面不该再问密码
        setCurrent(who);
        setCurrentUserId(who.user_id);
        setNeedAuth(false);
      } else {
        setNeedAuth(true);
      }
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [refreshUsers, probe]);

  // 全局兜底：任何接口返回 401 都意味着凭据失效，切回验证界面
  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const res = await original(...args);
      if (res.status === 401) {
        const url =
          typeof args[0] === "string"
            ? args[0]
            : (args[0] as Request)?.url || "";
        // 登录接口本身的 401 是「密码错误」，属于正常流程
        if (!url.includes("/api/login")) setNeedAuth(true);
      }
      return res;
    };
    return () => {
      window.fetch = original;
    };
  }, []);

  const switchTo = useCallback(
    async (userId: string, password?: string): Promise<SwitchResult> => {
      const pwd = password ?? getCredential(userId);
      if (!pwd) return { ok: false, needPassword: true };

      const res = await postLogin(userId, pwd);
      if (!res.ok) {
        // 密码可能已被管理员改掉，清掉本标签页里的旧缓存
        clearCredential(userId);
        return {
          ok: false,
          error: res.error || "密码不正确",
          needPassword: true,
        };
      }

      saveCredential(userId, pwd);
      setCurrentUserId(userId);

      const target = users.find((u) => u.user_id === userId);
      setCurrent(
        target || {
          user_id: userId,
          display_name: userId,
          avatar: "",
          is_admin: false,
          sort_order: 0,
        }
      );
      setNeedAuth(false);
      return { ok: true };
    },
    [users]
  );

  const signOut = useCallback(async () => {
    await postLogout();
    setCurrent(null);
    setNeedAuth(true);
  }, []);

  const value = useMemo<UserContextValue>(
    () => ({
      users,
      current,
      ready,
      needAuth,
      switchTo,
      refreshUsers,
      requireAuth: () => setNeedAuth(true),
      signOut,
    }),
    [users, current, ready, needAuth, switchTo, refreshUsers, signOut]
  );

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}
