import { NextResponse, type NextRequest } from "next/server";
import { MEMBER_COOKIE } from "@/lib/auth-server";
import { findMember } from "@/lib/users";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const member = findMember(body?.user);

  if (!member) {
    return NextResponse.json({ ok: false, error: "请选择家庭成员" }, { status: 400 });
  }

  const response = NextResponse.json({ ok: true, user: member });
  response.cookies.set(MEMBER_COOKIE, member.user_id, {
    httpOnly: true,
    sameSite: "strict",
    secure: req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  return response;
}
