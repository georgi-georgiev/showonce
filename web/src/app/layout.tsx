import "./globals.css";
import Link from "next/link";
import { Bricolage_Grotesque, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-display", axes: ["opsz"] });
const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono" });

export const metadata = { title: "ShowOnce", description: "Show a browser task once. Run it again with new inputs." };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${plex.variable} ${mono.variable}`}>
      <body>
        <header className="border-b border-border">
          <div className="mx-auto flex h-14 max-w-5xl items-center px-5">
            <Link href="/" className="flex items-center gap-2 font-display text-lg font-semibold tracking-tight no-underline">
              <span aria-hidden className="size-2.5 rounded-full bg-tally" />ShowOnce
            </Link>
            <nav className="ml-auto flex items-center gap-5 text-sm">
              <Link href="/how-it-works" className="text-muted-foreground no-underline hover:text-foreground">How it works</Link>
              <Link href="/install" className="text-muted-foreground no-underline hover:text-foreground">Get the extension</Link>
              <a href="https://github.com/georgi-georgiev/showonce" target="_blank" rel="noopener noreferrer" className="text-muted-foreground no-underline hover:text-foreground">GitHub</a>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-5 py-8">{children}</main>
      </body>
    </html>
  );
}
