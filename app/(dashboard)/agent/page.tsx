import { redirect } from "next/navigation";

// De triage staat in de instellingen; deze oude route stuurt daarheen.
export default function AgentPage() {
  redirect("/instellingen?categorie=triage");
}
