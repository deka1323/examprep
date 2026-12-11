import { Screen } from "@/components/ui.tsx";
import { SignupRequired } from "@/components/signup.tsx";

/** Opened when a guest past the free days starts something new (the API answers 403). */
export default function SignupRequiredScreen() {
  return (
    <Screen edges={["top", "bottom"]} scroll={false}>
      <SignupRequired />
    </Screen>
  );
}
