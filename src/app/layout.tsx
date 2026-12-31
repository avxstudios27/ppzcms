import type { Metadata } from "next";
import { PortalApp } from "@/components/portal/portal-app";
import { loadArtwork } from "@/components/portal/load-artwork";
import "./globals.css";
import "./live-floor.css";

export const metadata: Metadata = {
  title: { default: "Live floor | PowerPlay Zone", template: "%s | PowerPlay Zone" },
  description: "PowerPlay Zone front desk counter",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-IN"><body><PortalApp artwork={loadArtwork()}>{children}</PortalApp></body></html>;
}
