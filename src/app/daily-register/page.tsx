import type { Metadata } from "next";
import { Suspense } from "react";
import { DailyRegister } from "@/features/daily-register/daily-register";
import "./register.css";

export const metadata: Metadata = { title: "Daily register" };

export default function RegisterPage() {
  return <Suspense fallback={<h1 className="register-title">Daily register</h1>}><DailyRegister /></Suspense>;
}
