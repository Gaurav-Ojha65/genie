import type { Metadata } from "next";
import "./globals.css";


export const metadata: Metadata = {
  title: "Twiggy Genie — AI Food Ordering Copilot",
  description: "AI-native food delivery copilot powered by MCP with deterministic diet, allergen, and confirmation guardrails.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
