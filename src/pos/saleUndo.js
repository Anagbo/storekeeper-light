import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { isOtherSellerChosen } from "../db/envelope.js";
import { CASH_SALE_UNDO_WINDOW_MS, saleUndoState, undoCashSale, UNDO_SALE_ERROR } from "../db/sales.js";
import { secondsUntil } from "../lib/countdown.js";
import { useCan } from "../sync/role.js";
import { askSellerFirst } from "../sync/sellingAs.js";
import { localDateString } from "../utils/installments.js";
import { useBackBlock } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import { clearLastSale, getLastSale } from "./saleDraft.js";
import { isUndoableCashSale } from "./saleView.js";
import { useSellerList, useSellingAs } from "./sellingAsHooks.js";

// rules_global.undo_cash_sale (V2-6 run 3): Undo of a cash sale as the strip and Sale recorded (30) show it.

const REASON_KEYS = {
  [UNDO_SALE_ERROR.otherDay]: "saleUndo.otherDay",
  [UNDO_SALE_ERROR.countedSince]: "saleUndo.countedSince"
};

// The owner's words for a refused undo: the two reasons, and one line for everything else (a save that timed
// out too).
export function undoSaleMessage(code) {
  return t(REASON_KEYS[code] ?? "saleUndo.failed");
}

// Seconds left of the ten after the save; 0 when the clock went back (the save refuses that too).
export function undoSecondsLeft(createdAt, now) {
  return now < createdAt ? 0 : secondsUntil(createdAt + CASH_SALE_UNDO_WINDOW_MS, now);
}

// Point 9: the owner, and on a shared phone nobody else chosen on 87. Hidden until that is known.
function useMayUndoSale() {
  const owner = useCan("correct_debts");
  const { shared } = useSellerList();
  const sellerId = useSellingAs().seller?.userId ?? null;
  const [otherSeller, setOtherSeller] = useState(true);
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
  return owner && !otherSeller;
}

// The countdown of 28: redrawn every 250 ms, and it stops itself.
function useUndoSeconds(createdAt) {
  const [seconds, setSeconds] = useState(() => undoSecondsLeft(createdAt, Date.now()));
  useEffect(() => {
    if (undoSecondsLeft(createdAt, Date.now()) <= 0) return undefined;
    const timer = window.setInterval(() => {
      const left = undoSecondsLeft(createdAt, Date.now());
      setSeconds(left);
      if (left <= 0) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [createdAt]);
  return seconds;
}

// from: "strip" (the strip, and 30 straight after the sale: ten seconds) or "details" (30 in view mode: the sale's
// own day, nothing counted since). knownUndone: the screen already read that the sale was undone.
//   undone    undone here, on this phone elsewhere, or by another phone (a pull): the screen follows at once
//   shown     the button exists; disabled says it cannot be pressed now, message is the line that says why
//   seconds   what is left of the ten seconds (strip), else 0
export function useSaleUndo(sale, from, knownUndone = false) {
  const undoable = isUndoableCashSale(sale);
  // Read at each render, with no midnight timer: a screen left open past midnight is refused by the save, which
  // draws it again with the reason line.
  const today = localDateString(new Date());
  const state = useLiveQuery(async () => {
    if (!undoable) return null;
    try {
      return await saleUndoState(sale);
    } catch (error) {
      console.error(`Could not check whether sale ${sale.id} was undone.`, error);
      return null;
    }
  }, [sale?.id, undoable, today], null);
  const mayUndo = useMayUndoSale();
  const seconds = useUndoSeconds(undoable && from === "strip" ? sale.createdAt : NaN);
  const [undoneHere, setUndoneHere] = useState(false);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  useBackBlock(busy);

  const undone = undoable && (knownUndone || undoneHere || Boolean(state?.undone));
  // An undone sale leaves the strip, wherever it was undone: its Send receipt must not come back.
  useEffect(() => {
    if (undone && getLastSale()?.transactionId === sale.id) clearLastSale();
  }, [undone]);

  async function save() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailure("");
    try {
      await undoCashSale(sale.id, { from });
      setUndoneHere(true);
    } catch (error) {
      console.error(`Could not undo sale ${sale.id}.`, error);
      setFailure(undoSaleMessage(error?.code));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const refusal = from === "details" ? state?.refusal ?? null : null;
  const open = from === "strip" ? seconds > 0 : Boolean(state) && !refusal;
  return {
    undone,
    shown: undoable && mayUndo && !undone,
    disabled: busy || !open,
    seconds,
    message: undone ? "" : refusal ? undoSaleMessage(refusal) : failure,
    clearFailure: () => setFailure(""),
    // Shared phone with nobody chosen (the idle lock too): 87 asks first, as every save does.
    undo: () => { if (!askSellerFirst(() => void save())) void save(); }
  };
}
