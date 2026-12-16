import { Noto_Sans_Thai_Looped, Plus_Jakarta_Sans } from "next/font/google";
import AgencyShell from "@/components/agency/AgencyShell";

// Looped Thai reads more easily at small sizes than the loopless Plex used elsewhere.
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

export default function AgencyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${thai.variable} ${latin.variable} agency-os min-h-screen bg-os-bg text-os-text`}>
      <AgencyShell>{children}</AgencyShell>
    </div>
  );
}
