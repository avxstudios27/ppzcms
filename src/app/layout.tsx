import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "New entry | PowerPlay Zone",
  description: "PowerPlay Zone front desk counter",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-IN"><body>{children}</body></html>;
}
