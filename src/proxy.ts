import { NextResponse, type NextRequest } from "next/server";

export function proxy(req: NextRequest) {
  const pageMember = req.headers.get("x-health-page-member");
  if (pageMember && pageMember !== req.cookies.get("ht_home_member")?.value) {
    return NextResponse.json({ ok: false, error: "家庭成员已在其他标签页切换" }, { status: 409 });
  }
  if (req.method === "GET" || req.method === "HEAD") return NextResponse.next();

  // Browser requests must come from this site. Shortcuts can send a POST
  // without browser headers, through the private Tailscale Serve endpoint.
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    (origin && origin !== `https://${host}` && origin !== `http://${host}`)
  ) {
    return NextResponse.json({ ok: false, error: "请求来源不匹配" }, { status: 403 });
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
