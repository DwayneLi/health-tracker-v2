import type { Metadata } from "next";
import NavBar from "@/components/NavBar";
import UserProvider from "@/components/UserProvider";
import AppShell from "@/components/AppShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "健康追踪",
  description: "个人健康数据追踪仪表盘",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-gray-50 text-gray-900">
        <UserProvider>
          <NavBar />
          <AppShell>{children}</AppShell>
        </UserProvider>
      </body>
    </html>
  );
}
