import { ArtworkProvider } from "@/components/portal/artwork";
import { loadArtwork } from "@/components/portal/load-artwork";
import { NewEntry } from "@/features/new-entry/new-entry";

export default function NewEntryPage() {
  return <ArtworkProvider artwork={loadArtwork()}><NewEntry /></ArtworkProvider>;
}
