import type { Metadata } from "next";
import { Noto_Sans_Thai_Looped, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

// Looped Thai reads more easily at small sizes; Plus Jakarta for Latin and numbers.
const thai = Noto_Sans_Thai_Looped({
  variable: "--font-os-thai",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});
const latin = Plus_Jakarta_Sans({
  variable: "--font-os-latin",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Marktech OS — Data-Driven Agency Platform",
  description:
    "ระบบบริหารจัดการองค์กร All-in-one สำหรับ Marktech Media — CRM, Operation, Accounting, HR, AI Brain, Ticketing",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="th"
      className={`${thai.variable} ${latin.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-background text-foreground">
        {children}
      </body>
    </html>
  );
}
