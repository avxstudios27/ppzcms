"use client";

import { createContext, useContext, type ReactNode, type RefObject } from "react";
import type { CollectionAttempt } from "@/lib/register";
import type { PaymentDraft } from "@/lib/counter-types";
import type { useCounter } from "@/features/new-entry/use-counter";

type PortalCounter = ReturnType<typeof useCounter> & {
  openFood: boolean;
  registerSearch: { text: string; revision: number };
  setRegisterSearch: (text: string) => void;
  customerSearch: string;
  setCustomerSearch: (text: string) => void;
  registerAttempts: RefObject<Map<string, CollectionAttempt>>;
  registerPaymentDrafts: Record<string, PaymentDraft>;
  saveRegisterPaymentDraft: (id: string, draft?: PaymentDraft) => void;
  quickSale: boolean;
  setQuickSale: (open: boolean) => void;
  setOpenFood: (open: boolean) => void;
};

const CounterContext = createContext<PortalCounter | null>(null);
export const CounterProvider = CounterContext.Provider;

export const useOptionalPortalCounter = () => useContext(CounterContext);

export function usePortalCounter() {
  const counter = useOptionalPortalCounter();
  if (!counter) throw new Error("Counter context is unavailable.");
  return counter;
}

export type PortalChildren = { children: ReactNode };
