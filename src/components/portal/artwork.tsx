"use client";

import { createContext, useContext, type ReactNode } from "react";

export type ArtworkMap = Record<string, string>;

const ArtworkContext = createContext<ArtworkMap>({});

export function ArtworkProvider({ artwork, children }: { artwork: ArtworkMap; children: ReactNode }) {
  return <ArtworkContext.Provider value={artwork}>{children}</ArtworkContext.Provider>;
}

export function Artwork({ name, size = 18 }: { name: string; size?: number }) {
  const markup = useContext(ArtworkContext)[name];

  // These are the supplied, build-time assets only. No record or input data enters the markup.
  return (
    <span
      className="artwork"
      aria-hidden="true"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
