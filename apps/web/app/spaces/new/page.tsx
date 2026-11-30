import type { Metadata } from "next";
import { NewSpace } from "./new-space";

export const metadata: Metadata = {
  title: "New Space · FinCanvas",
  robots: { index: false, follow: false },
};

/** Make a Space from a template (step 4.4) or from blank (4.6). */
export default function NewSpacePage() {
  return (
    <main>
      <h1>New Space</h1>
      <NewSpace />
    </main>
  );
}
