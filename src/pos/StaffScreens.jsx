import { posText as t } from "./i18n.js";
import { PosBackButton, PosPage } from "./PosComponents.jsx";

// 82 Staff and devices (owner only; ownerRoutes.js sends a salesperson Home).
export function StaffAndDevices({ onBack }) {
  return (
    <PosPage className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="text-2xl font-title">{t("staff.title")}</h1>
      </div>
    </PosPage>
  );
}
