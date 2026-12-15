import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";
import Providers from "./providers";
import { Header, DataBadge } from "./ui";
import Ticker from "./Ticker";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font" });
const display = Bricolage_Grotesque({ subsets: ["latin"], display: "swap", variable: "--font-display" });

export const metadata: Metadata = {
  title: "Naigo — Hedge your goal against your currency",
  description: "Save in dollars. Plan in your currency. Self-custody stablecoin savings goals on Solana, planned with live CoinGecko exchange rates.",
};

export const viewport: Viewport = { themeColor: "#0a0b0a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${display.variable}`}>
      <body>
        <Providers>
          <Header />
          <Ticker />
          <main className="main">{children}</main>
          <footer className="footer">
            <DataBadge />
            <p>Your money stays in your wallet. Naigo never holds funds.</p>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
