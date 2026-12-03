import { NextResponse } from "next/server";
import { FAMILY_MEMBERS } from "@/lib/users";

export function GET() {
  return NextResponse.json({ ok: true, users: FAMILY_MEMBERS });
}
