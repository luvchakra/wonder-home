/** Photos a scenario sends, drawn here so none is anybody's real paper. */
import { openBrowser } from "./browser.mjs";

import { day } from "./days.mjs";

const PAPERS = {
  "gas-bill": () => `<h1>Indraprastha Gas</h1><p>Customer no. 7003418826 &nbsp; Bill no. 90114</p><table>
    <tr><td>Previous reading</td><td>1,482</td></tr><tr><td>Present reading</td><td>1,511</td></tr>
    <tr><td>Gas charges</td><td>Rs 1,091.43</td></tr><tr><td>Taxes</td><td>Rs 54.57</td></tr>
    <tr class="total"><td>Amount payable</td><td>Rs 1,146.00</td></tr><tr class="total"><td>Pay by</td><td>${day(9).digits}</td></tr></table>`,
};

export async function picture(name) {
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 760, height: 620 } });
    await page.setContent(`<style>body{margin:0;background:#8b7a66;font:20px Georgia}main{background:#fbf7ec;margin:60px 70px;padding:20px 34px;transform:rotate(-4deg);filter:blur(.4px)}table{width:100%}td{padding:7px 0}td+td{text-align:right}.total{font-weight:bold}</style><main>${PAPERS[name]()}</main>`);
    return { name: `${name}.jpg`, type: "image/jpeg", bytes: await page.screenshot({ type: "jpeg", quality: 70 }) };
  } finally {
    await browser.close();
  }
}
