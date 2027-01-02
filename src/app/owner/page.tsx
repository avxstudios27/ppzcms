import type { Metadata } from "next";
import { OwnerPanel } from "@/features/owner/owner-panel";
import "../daily-register/register.css";
import "./owner.css";

export const metadata: Metadata = { title: "Owner panel" };

export default function OwnerPage() {
  return <OwnerPanel />;
}
