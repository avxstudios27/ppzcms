import type { Metadata } from "next";
import { CustomersPage } from "@/features/customers/customers-page";
import "../daily-register/register.css";
import "./customers.css";

export const metadata: Metadata = { title: "Customers" };

export default function CustomersRoute() {
  return <CustomersPage />;
}
