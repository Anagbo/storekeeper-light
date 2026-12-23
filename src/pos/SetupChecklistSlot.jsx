// Where Home (22) shows the owner's setup card (rules_global.setup_checklist): the check runs here, and the card's file is
// asked for only when a required row is left to do. Until every answer is known, and in a finished shop, it is nothing.
import { useLazyPart } from "./lazyScreens.jsx";
import { useSetupChecklist } from "./setupChecklist.js";

export default function SetupChecklistSlot({ onNavigate, wide = false }) {
  const checklist = useSetupChecklist();
  const Card = useLazyPart("setupCard", "default", Boolean(checklist));
  return Card && <Card checklist={checklist} onNavigate={onNavigate} wide={wide} />;
}
