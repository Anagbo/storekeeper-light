import { useEffect, useState } from "react";
import { db } from "../db/db.js";
import { isOtherSellerChosen } from "../db/envelope.js";
import { useSellerList, useSellingAs } from "./sellingAsHooks.js";

// can() follows the signed-in account: what is the owner's alone is also hidden while somebody else is
// chosen on 87. null until that is known; true when it could not be read.
export function useOtherSellerChosen() {
  const { shared } = useSellerList();
  const sellerId = useSellingAs().seller?.userId ?? null;
  const [otherSeller, setOtherSeller] = useState(null);
  useEffect(() => {
    let live = true;
    isOtherSellerChosen(db).then(
      (other) => { if (live) setOtherSeller(other); },
      (error) => {
        console.error("Could not check who is selling.", error);
        if (live) setOtherSeller(true);
      }
    );
    return () => { live = false; };
  }, [shared, sellerId]);
  return otherSeller;
}

// For a screen that is the owner's alone: true when it may show its content. It goes Back when somebody else
// is chosen on 87 while it is open.
export function useClosesForOtherSeller(onBack) {
  const otherSeller = useOtherSellerChosen();
  useEffect(() => { if (otherSeller === true) onBack(); }, [otherSeller]);
  return otherSeller === false;
}
