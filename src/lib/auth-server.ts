import { NextResponse, type NextRequest } from "next/server";
import { findMember } from "./users";

export const MEMBER_COOKIE = "ht_home_member";

export function requireUser(req: NextRequest) {
  return findMember(req.cookies.get(MEMBER_COOKIE)?.value);
}

export function requireSyncUser(req: NextRequest) {
  const member = req.headers.get("x-health-member");
  return member === null ? requireUser(req) : findMember(member);
}

export function unauthorized(message = "请先选择家庭成员") {
  return NextResponse.json({ ok: false, error: message }, { status: 401 });
}
