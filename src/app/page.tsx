import { connection } from "next/server";
import { TriageApp } from "@/components/TriageApp";

export default async function Home() {
  await connection();
  return <TriageApp />;
}
