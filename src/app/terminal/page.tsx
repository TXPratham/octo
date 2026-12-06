import { connection } from "next/server";
import { JudgeTerminalPage } from "@/components/pages/JudgeTerminalPage";

export default async function TerminalRoutePage() {
  await connection();
  return <JudgeTerminalPage />;
}
