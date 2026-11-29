import type { Metadata } from "next";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Create an account · FinCanvas" };

export default function SignUpPage() {
  return (
    <main>
      <h1>Create an account</h1>
      <SignUpForm />
    </main>
  );
}
