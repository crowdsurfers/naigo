import type { Metadata } from "next";
import Providers from "./providers";
import { Header, DataBadge } from "./ui";
import "./globals.css";

export const metadata: Metadata = {
  title: "Naira Goals — save in dollars, plan in naira",
  description: "Self-custody USDC savings goals for Nigerians, planned with live CoinGecko naira rates.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <Header />
          <main className="main">{children}</main>
          <footer className="footer">
            <DataBadge />
            <p>Your money stays in your wallet. This app never holds funds.</p>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
