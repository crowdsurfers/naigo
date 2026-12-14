import type { Metadata } from "next";
import Providers from "./providers";
import { Header, DataBadge } from "./ui";
import "./globals.css";

export const metadata: Metadata = {
  title: "Naira Goals — save in dollars, plan in your currency",
  description: "Self-custody stablecoin savings goals, planned with live CoinGecko exchange rates in your own currency.",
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
