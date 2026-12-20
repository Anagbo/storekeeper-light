// rules_global.screen_hierarchy: every screen part that does not use src/pos/ScreenHeader.jsx yet (read by
// tests/screenHeaderScan.test.js). One line per part: file under src, top-level component, header kind, batch.
// A roll-out batch converts its parts and removes their lines; the roll-out is finished when this list is empty.
// Never add a line for a new screen: use the shared parts.
// Kinds: tab (a tab screen, no Back), inner (Back and a title, or the helper that draws them), result (saved and
// result screens, no Back), sheet (sheets and dialogs), block (cards and lists inside a screen), signin, setup, wide
// (drawn only on wide screens). A screen whose header comes from a helper in another file has no line of its own
// (Forgot your PIN, Connect my shop, Your recovery code and Not sent use AuthForm.jsx AuthPage).
const batch = (number, entries) => entries.map(([file, name, kind]) => ({ file: file === "App" ? "App.jsx" : `pos/${file}.jsx`, name, kind, batch: number }));

export const NOT_CONVERTED = [
  // The tabs, and the Items screens that share one header helper.
  ...batch(1, [
    ["Home", "Home", "tab"],
    ["Sell", "Sell", "tab"],
    ["SellWithItems", "SellWithItems", "tab"],
    ["OwedScreens", "PeopleWhoOweYou", "tab"],
    ["TodaysTransactions", "TodaysTransactions", "tab"],
    ["CreditScreens", "WhoOwesYou", "inner"],
    ["ItemScreens", "ScreenHeader", "inner"],
    ["ItemScreens", "MyItems", "tab"],
    ["ItemScreens", "EditItem", "inner"],
    ["ItemScreens", "StarterList", "inner"]
  ]),
  // More details and its three groups.
  ...batch(2, [
    ["MoreDetails", "MoreDetails", "inner"],
    ["WhatSells", "WhatSells", "inner"],
    ["WhatSellsMoney", "MoneyCard", "block"],
    ["WhatSellsMoney", "AgainstBefore", "block"],
    ["SpendingAgainst", "SpendingAgainst", "block"],
    ["BusiestTimes", "CountChart", "block"],
    ["BusiestTimes", "BusiestTimes", "block"],
    ["HowMyStockFared", "HowMyStockFared", "inner"],
    ["HowMyStockFared", "DeliveryRow", "block"],
    ["DetailsList", "ListCard", "block"],
    ["CustomersAndSellers", "CustomersAndSellers", "inner"],
    ["SellersCard", "SellersCard", "block"],
    ["OwedByAge", "OwedByAge", "block"]
  ]),
  // Stock, suppliers, customer and shop screens.
  ...batch(3, [
    ["ItemDeliveries", "ItemDeliveries", "inner"],
    ["ItemDeliveries", "BatchCard", "block"],
    ["StockArrived", "StockArrived", "inner"],
    ["CountStock", "CountStock", "inner"],
    ["SupplierScreens", "SpentMoney", "inner"],
    ["SupplierScreens", "StockOnCredit", "inner"],
    ["SupplierScreens", "YouOweSuppliers", "inner"],
    ["CustomerRecordView", "CustomerRecordView", "inner"],
    ["CustomerSignature", "CustomerSignature", "inner"],
    ["AddShop", "AddShop", "inner"]
  ]),
  // Credit, collecting and paying.
  ...batch(4, [
    ["CreditScreens", "NewPerson", "inner"],
    ["CreditScreens", "WhenWillTheyPay", "inner"],
    ["CreditScreens", "ALittleAtATime", "inner"],
    ["ManualDebtScreens", "ManualDebtAmount", "inner"],
    ["ReviewAndPay", "ReviewAndPay", "inner"],
    ["SplitPayment", "SplitPayment", "inner"],
    ["DebtCollection", "CollectPayPartScreen", "inner"],
    ["DebtCollection", "CollectSplitPayment", "inner"],
    ["DebtCollection", "DebtorDetail", "inner"],
    ["PartyCard", "PartyCard", "block"]
  ]),
  // MoMo.
  ...batch(5, [
    ["MoMoScreens", "BackTitle", "inner"],
    ["MoMoScreens", "MoMoChoice", "inner"],
    ["MoMoScreens", "MoMoDirect", "inner"],
    ["MoMoScreens", "PaymentSettings", "inner"],
    ["MoMoScreens", "MoMoSetup", "inner"],
    ["MoMoScreens", "MoMoPayment", "inner"],
    ["MoMoScreens", "MoMoWaiting", "inner"],
    ["MoMoScreens", "MoMoCode", "inner"],
    ["MoMoScreens", "MoMoNotCompleted", "inner"]
  ]),
  // My plan.
  ...batch(6, [
    ["PlanScreens", "BackTitle", "inner"],
    ["PlanScreens", "MyPlan", "inner"],
    ["PlanScreens", "PlanPayMethod", "inner"],
    ["PlanScreens", "PlanPayCash", "inner"],
    ["PlanScreens", "PlanPayMoMo", "inner"],
    ["PlanScreens", "PlanPayPhone", "inner"],
    ["PlanScreens", "PlanPaymentResult", "result"]
  ]),
  // Settings, staff, backup.
  ...batch(7, [
    ["SettingsScreens", "SettingsProfitTools", "inner"],
    ["SettingsScreens", "SettingsGroup", "block"],
    ["BackupRestore", "BackupRestore", "inner"],
    ["StaffScreens", "StaffPage", "inner"],
    ["StaffScreens", "StaffList", "block"],
    ["StaffScreens", "StaffMember", "inner"],
    ["StaffPhone", "StaffPhone", "inner"],
    ["PlannedScreen", "PlannedScreen", "inner"]
  ]),
  // Saved and result screens, and the notices on a page.
  ...batch(8, [
    ["SaleRecorded", "SaleRecorded", "result"],
    ["SaleRecorded", "SaleSaved", "result"],
    ["SaleRecorded", "SaleRecordedView", "result"],
    ["CreditScreens", "CreditSaved", "result"],
    ["SavedCreditSummary", "SavedCreditSummary", "result"],
    ["ManualDebtScreens", "ManualDebtSaved", "result"],
    ["DebtCollection", "PaymentReceived", "result"],
    ["PosErrorBoundary", "PosErrorBoundary", "result"],
    ["StockNotice", "StockNotice", "block"],
    ["ConnectNotice", "ConnectNotice", "block"]
  ]),
  // Sheets and dialogs: the account, who is selling, the sale.
  ...batch(9, [
    ["AccountSheet", "AccountSheet", "sheet"],
    ["ShopSwitcher", "ShopSwitcher", "sheet"],
    ["SignOutDialog", "SignOutDialog", "sheet"],
    ["WhoIsSelling", "WhoIsSelling", "sheet"],
    ["SellerPin", "SellerPin", "sheet"],
    ["SellerPin", "SellerPinOwnerSets", "sheet"],
    ["SaleSheet", "SaleSheet", "sheet"],
    ["LargeAmountConfirm", "LargeAmountDialog", "sheet"],
    ["LeaveDraftDialog", "LeaveDraftDialog", "sheet"]
  ]),
  // Sheets and dialogs: My money's own, editors, reminders.
  ...batch(10, [
    ["MyMoneyDates", "OtherDatesSheet", "sheet"],
    ["ProfitDetails", "ProfitDetailsSheet", "sheet"],
    ["ProfitDetails", "SectionTitle", "sheet"],
    ["ReminderCheck", "ReminderAgainSheet", "sheet"],
    ["WhatsAppOfflineSheet", "WhatsAppOfflineChoices", "sheet"],
    ["CorrectDelivery", "CorrectDelivery", "sheet"],
    ["SupplierEditor", "SupplierEditor", "sheet"],
    ["CustomerContactEditor", "CustomerContactEditor", "sheet"],
    ["ItemScreens", "DeleteItem", "sheet"],
    ["ItemScreens", "StarterBrowse", "sheet"]
  ]),
  // Sheets and dialogs: Collect, the phone lock, records and access questions.
  ...batch(11, [
    ["DebtCollection", "CollectionSheet", "sheet"],
    ["DebtCollection", "CollectionSheetError", "sheet"],
    ["OwnerLock", "LockSheet", "sheet"],
    ["OwnerLock", "TITLE", "sheet"],
    ["OwnerLock", "SetLockPin", "sheet"],
    ["OwnerLock", "UnlockPhone", "sheet"],
    ["OwnerLock", "ChangeLockPin", "sheet"],
    ["OwnerLock", "RemoveLockPin", "sheet"],
    ["LocalRecordsQuestion", "LocalRecordsQuestionDialog", "sheet"],
    ["AccessLost", "AccessLostScreen", "sheet"],
    ["PlanLimitNotice", "PlanLimitNotice", "block"]
  ]),
  // Start, sign-in and Setup.
  ...batch(12, [
    ["App", "StartProblem", "signin"],
    ["AuthForm", "AuthPage", "signin"],
    ["SignInScreens", "SignIn", "signin"],
    ["SetupScreens", "HowDoYouWantToSell", "setup"],
    ["SetupScreens", "WhatDoYouSell", "setup"],
    ["SetupScreens", "MoreCategories", "setup"],
    ["SetupScreens", "HowMuchIsItem", "setup"],
    ["SetupScreens", "HowManyItem", "setup"]
  ]),
  // Drawn only on wide screens.
  ...batch(13, [
    ["ItemScreens", "ItemsWide", "wide"],
    ["ItemScreens", "ItemEditor", "wide"],
    ["OwedScreens", "WideOwed", "wide"],
    ["SellWithItemsWide", "SellWithItemsWide", "wide"],
    ["SettingsPane", "SettingsPane", "wide"],
    ["TodaysTransactions", "WideTransactions", "wide"]
  ])
];
