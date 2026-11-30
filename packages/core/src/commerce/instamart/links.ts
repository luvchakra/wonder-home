/**
 * Where "Finish in the Swiggy app" goes when Instamart takes only UPI for a
 * cart. Swiggy documents no deep link to the Instamart cart (checked
 * 2026-11-30 at mcp.swiggy.com/builders); this is Swiggy's own Instamart page,
 * which opens the Swiggy app where it is installed. The cart is already in the
 * person's Swiggy account, so it is there when they open their cart.
 */
export const SWIGGY_INSTAMART_APP_URL = "https://www.swiggy.com/instamart";
