import { adminClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// No baseURL: the client uses the page's own origin (/api/auth is forwarded to the API).
export const authClient = createAuthClient({
  plugins: [twoFactorClient(), adminClient()],
});
