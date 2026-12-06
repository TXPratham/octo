import { connection } from "next/server";
import { CommsAgencyPage } from "@/components/pages/CommsAgencyPage";

export default async function CommsRoutePage() {
  await connection();
  return <CommsAgencyPage />;
}
