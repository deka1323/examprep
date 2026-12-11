import "./globals.css";

import { themeCss } from "@examprep/ui-tokens";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "Creator portal", template: "%s · Creator portal" },
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <style dangerouslySetInnerHTML={{ __html: themeCss() }} />
      </head>
      <body className="min-h-dvh bg-background font-sans text-[15px] leading-relaxed text-text">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
