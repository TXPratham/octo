import { connection } from "next/server";
import { WallDashboardPage } from "@/components/pages/WallDashboardPage";

export default async function WallPage() {
  await connection();
  return <WallDashboardPage />;
}
