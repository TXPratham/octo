import { connection } from "next/server";
import { SensorsPage } from "@/components/pages/SensorsPage";

export default async function SensorsRoutePage() {
  await connection();
  return <SensorsPage />;
}
