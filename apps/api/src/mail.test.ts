import { describe, expect, it } from "vitest";

import { disabledEmailSender, welcomeEmail } from "./mail.ts";

describe("welcome email", () => {
  it("greets by name and says where the progress is saved", () => {
    const mail = welcomeEmail("asha@gmail.com", "Asha");
    expect(mail.text).toContain("Hello Asha,");
    expect(mail.text).toContain("asha@gmail.com");
    expect(mail.html).toContain("https://jagoronapp.in/legal/delete-account");
    expect(welcomeEmail("asha@gmail.com", null).text).toContain("Hello,");
  });

  it("escapes a name taken from Google", () => {
    expect(welcomeEmail("a@b.in", "<img>").html).not.toContain("<img>");
  });

  it("does nothing while email is switched off", async () => {
    await expect(disabledEmailSender.sendWelcome("a@b.in", null)).resolves.toBeUndefined();
  });
});
