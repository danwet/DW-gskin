import { AppProvider } from "@/components/AppProvider";
import { InboxProvider } from "@/components/AgentInbox";
import { AppShell } from "@/components/AppShell";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      {/* De inbox staat boven de routes: wisselen van scherm laadt niets opnieuw. */}
      <InboxProvider>
        <AppShell>{children}</AppShell>
      </InboxProvider>
    </AppProvider>
  );
}
