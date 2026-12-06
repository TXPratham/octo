import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Disaster Control-Room Triage | Decision-Support Prototype",
  description:
    "Multilingual Hindi, Bengali, and English disaster message triage decision-support prototype with human verification and anti-hallucination guards.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased bg-[#F8FAFC] text-[#1E293B]">
      <body className="min-h-full flex flex-col bg-[#F8FAFC] text-[#1E293B]">
        {children}
      </body>
    </html>
  );
}
