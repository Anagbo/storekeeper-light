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
