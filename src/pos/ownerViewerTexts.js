// The words an owner sees about an owner who may only look (rules_global.view_only_owner): on Staff and devices, on the page
// that adds one and on his page. Added to the one list of texts when Settings is fetched.
import { addTexts } from "./startTexts.js";

export { posText } from "./i18n.js";

addTexts({
  "viewers.add": "Add owner (view only)",
  "viewers.addNote": "They sign in on their own phone with this number and PIN. They see all your shops but can’t sell or change anything.",
  "viewers.seesProfit": "Sees profit and costs",
  "viewers.changeLater": "You can change this later.",
  "viewers.whoChanged": "{name} can see who changed this, and when.",
  "viewers.removeAsk": "Remove {name}?",
  "viewers.removeNote": "They will no longer see your shops. Their phone will say that you removed them."
});
