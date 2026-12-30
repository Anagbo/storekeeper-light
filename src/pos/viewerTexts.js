// The words only the owner who may only look sees (rules_global.view_only_owner point 10), added to the one list of texts
// when his Home is fetched. Every other word of it is in i18n.js already.
import { addTexts } from "./startTexts.js";

export { posText } from "./i18n.js";

addTexts({
  "viewerHome.loading": "Loading…",
  "viewerHome.lowAndNone": "{low} low · {none} none",
  "viewerHome.profitFromItems": "Profit from items",
  "viewerHome.changes": "Undone and changed",
  "viewerHome.changesToday": "{n} today",
  "viewerHome.changesWeek": "{n} this week",
  "viewerHome.changesMonth": "{n} this month"
});
