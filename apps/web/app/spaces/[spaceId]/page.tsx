import type { Metadata } from "next";
import { SpaceFeed } from "./space-feed";

export const metadata: Metadata = {
  title: "Space · FinCanvas",
  robots: { index: false, follow: false },
};

/**
 * One Space: the prompt bar and the live feed (Phase 3). The canvas with boards and cards
 * replaces most of this page in Phase 6; the feed stays.
 */
export default async function SpacePage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { spaceId } = await params;
  return (
    <main className="space-page">
      <SpaceFeed spaceId={spaceId} />
    </main>
  );
}
