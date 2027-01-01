import type { FoodLine, FoodPick, MenuProduct, Order } from "./counter-types.ts";
import { MAGGI_PAISE, validAmount } from "./pricing.ts";

export const demoMenu: MenuProduct[] = [{ id: "maggi", name: "Maggi", unitPaise: MAGGI_PAISE }];
export const validFoodQuantity = (quantity: number) => Number.isInteger(quantity) && quantity >= 0 && quantity <= 9999;

export function addFood(lines: FoodLine[], picks: FoodPick[], menu: MenuProduct[]) {
  const next = [...lines];
  for (const pick of picks) {
    const product = menu.find(({ id }) => id === pick.productId);
    if (!product || product.unitPaise !== pick.unitPaise) throw new Error("The menu price changed. Review the current price and try again.");
    const index = next.findIndex((line) => line.productId === product.id && line.unitPaise === product.unitPaise);
    const quantity = (next[index]?.quantity ?? 0) + pick.quantity;
    if (!validFoodQuantity(pick.quantity) || !pick.quantity || !validFoodQuantity(quantity)
      || !validAmount(quantity * product.unitPaise)) throw new Error("Enter a valid food quantity.");
    const line = { ...pick, quantity, id: next[index]?.id ?? crypto.randomUUID(), name: product.name };
    if (index === -1) next.push(line);
    else next[index] = line;
  }
  return next;
}

export function foodLines(order: Order): FoodLine[] {
  const legacy = order.draft.extras.maggi;
  return [
    ...(legacy ? [{ id: "legacy-maggi", productId: "maggi", name: "Maggi", quantity: legacy, unitPaise: order.legacyMaggiPaise === undefined ? MAGGI_PAISE : order.legacyMaggiPaise / legacy }] : []),
    ...(order.food ?? []).filter(({ quantity }) => quantity > 0),
  ];
}

export function paymentStatus(order: Order) {
  if (!order.balancePaise) return "Paid";
  return order.balancePaise === order.finalPaise ? "Unpaid" : "Partially paid";
}
