import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activityIds } from "@/lib/catalog";
import type { ArtworkMap } from "./artwork";

const uiIcons = ["back", "bell", "book", "cal", "coins", "cup", "down", "edit", "exit", "export", "flash", "floor", "lock", "phone", "play", "plus", "right", "search", "time", "tick", "users", "x"];

export function loadArtwork(): ArtworkMap {
  return Object.fromEntries([
    ...uiIcons.map((name) => [name, "ui"] as const),
    ...activityIds.map((name) => [name, "activities"] as const),
  ].map(([name, folder]) => [
    name,
    readFileSync(join(process.cwd(), "design", "assets", folder, `${name}.svg`), "utf8"),
  ]));
}
