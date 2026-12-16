import AgencyShell from "@/components/agency/AgencyShell";

// Fonts are loaded once in the root layout for the whole site.
export default function AgencyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="agency-os min-h-screen bg-os-bg text-os-text">
      <AgencyShell>{children}</AgencyShell>
    </div>
  );
}
