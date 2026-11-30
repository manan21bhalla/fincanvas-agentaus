import type { Metadata } from "next";
import { SpaceSettings } from "./space-settings";

export const metadata: Metadata = {
  title: "Space settings · FinCanvas",
  robots: { index: false, follow: false },
};

/** A Space's settings. For now: which of your other Spaces it can read (step 4.7b). */
export default async function SpaceSettingsPage({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}) {
  const { spaceId } = await params;
  return (
    <main>
      <SpaceSettings spaceId={spaceId} />
    </main>
  );
}
