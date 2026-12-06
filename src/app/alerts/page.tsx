import { connection } from "next/server";
import { PublicAlertsPage } from "@/components/pages/PublicAlertsPage";

export default async function AlertsRoutePage() {
  await connection();
  return <PublicAlertsPage />;
}
