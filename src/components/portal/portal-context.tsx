"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { useCounter } from "@/features/new-entry/use-counter";

type PortalCounter = ReturnType<typeof useCounter> & {
  openFood: boolean;
  quickSale: boolean;
  setQuickSale: (open: boolean) => void;
  setOpenFood: (open: boolean) => void;
};

const CounterContext = createContext<PortalCounter | null>(null);
export const CounterProvider = CounterContext.Provider;

export function usePortalCounter() {
  const counter = useContext(CounterContext);
  if (!counter) throw new Error("Counter context is unavailable.");
  return counter;
}

export type PortalChildren = { children: ReactNode };
