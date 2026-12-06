import { connection } from "next/server";
import { AuditTrailPage } from "@/components/pages/AuditTrailPage";

export default async function AuditRoutePage() {
  await connection();
  return <AuditTrailPage />;
}
