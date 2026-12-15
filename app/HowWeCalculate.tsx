// "How we calculate this": a short, collapsible explainer. Wording mirrors lib/rates.ts,
// lib/readiness.ts and app/api/wallet-check (keep them in step if the maths changes).

const ESTIMATE = "These are estimates from current CoinGecko data, not guarantees. Exchange rates and token prices can move more than past data suggests.";

export default function HowWeCalculate({ part }: { part: "plan" | "readiness" }) {
  return (
    <details className="howcalc">
      <summary>How we calculate this</summary>
      {part === "plan" ? (
        <ul className="small">
          <li>
            <b>Weekly plan:</b> we load a year of CoinGecko daily prices for your currency against the goal&apos;s stablecoin.
            From the last 90 days we take the trend (drift) and the volatility (σ) of the rate.
            The weekly amount is what&apos;s left to save, divided by the weeks to the due date.
          </li>
          <li>
            <b>Target:</b> a goal that follows the dollar (or euro) is fixed in the stablecoin at the rate on the day you created it.
            A goal with a fixed local price adds a cautious buffer: we plan for your currency being 1σ stronger than its trend by the due date, so you save a little more.
          </li>
          <li>
            <b>Value protected:</b> each deposit is valued at CoinGecko&apos;s rate on the day it arrived, compared with today&apos;s rate.
          </li>
        </ul>
      ) : (
        <ul className="small">
          <li>
            <b>Prices:</b> each token&apos;s price and liquidity come from CoinGecko&apos;s onchain pool data.
            We leave out tokens with no price, under $10,000 of liquidity, or a holding worth more than half the token&apos;s liquidity, because they likely can&apos;t be sold at that price.
            Dust and anything beyond your 30 largest holdings is left out too.
          </li>
          <li>
            <b>Bad week:</b> each token&apos;s 1σ weekly move, from 90 days of CoinGecko daily prices. A token with no price history counts as fully at risk.
          </li>
          <li>
            <b>Stress test:</b> replays the last 90 days of prices and rates to show how much of the goal this wallet would have covered on each day, next to holding the goal&apos;s stablecoin.
          </li>
        </ul>
      )}
      <p className="muted tiny" style={{ margin: "8px 0 0" }}>{ESTIMATE}</p>
    </details>
  );
}
