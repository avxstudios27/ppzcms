import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activityIds } from "@/lib/catalog";
import type { ArtworkMap } from "./artwork";

const uiIcons = ["bell", "book", "cal", "coins", "cup", "down", "edit", "exit", "flash", "floor", "lock", "play", "plus", "search", "time", "tick", "users", "x"];

export function loadArtwork(): ArtworkMap {
  return Object.fromEntries([
    ...uiIcons.map((name) => [name, "ui"] as const),
    ...activityIds.map((name) => [name, "activities"] as const),
  ].map(([name, folder]) => [
    name,
    readFileSync(join(process.cwd(), "design", "assets", folder, `${name}.svg`), "utf8"),
  ]));
}
