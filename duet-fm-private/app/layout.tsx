import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Duet FM — Listening room",
  description: "Play original lossless instrumentals and listen with friends.",
  icons: { icon: "/duet.svg" },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
