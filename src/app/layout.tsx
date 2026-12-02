import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Daybook — Cash flow, clearly.",
  description: "A secure, multi-workspace daybook and cash ledger for your business.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
