import { applyMomoPick, getCarriedPaymentParts, getInitialPaymentParts } from "./paymentAmount.js";
import { toPesewas } from "../lib/money.js";
import { isLockedMomoRow } from "./splitTender.js";
import { normalizeSaleItems, saleLineCount, totalSaleItemsPesewas } from "../lib/saleItems.js";
import { QUANTITY_SCALE } from "../lib/quantity.js";
import { DEFAULT_UNIT } from "../lib/units.js";

export const POS_ROUTES = Object.freeze({
  Sell: "Sell",
  SplitPayment: "SplitPayment",
  WhoOwesYou: "WhoOwesYou",
  WhenWillTheyPay: "WhenWillTheyPay",
  ALittleAtATime: "ALittleAtATime",
  SellWithItems: "SellWithItems",
  ReviewAndPay: "ReviewAndPay",
  HowDoYouWantToSell: "HowDoYouWantToSell",
  Home: "Home",
  TodaysTransactions: "TodaysTransactions",
  CollectPayment: "CollectPayment",
  CollectPayPart: "CollectPayPart",
  PaymentReceived: "PaymentReceived",
  DebtorDetail: "DebtorDetail",
  ManualDebtAmount: "ManualDebtAmount",
  ManualDebtSaved: "ManualDebtSaved",
  SaleRecorded: "SaleRecorded",
  CreditSaved: "CreditSaved",
  PeopleWhoOweYou: "PeopleWhoOweYou",
  MyMoney: "MyMoney",
  NewPerson: "NewPerson",
  WhatDoYouSell: "WhatDoYouSell",
  YourStarterList: "YourStarterList",
  YourStarterListGrouped: "YourStarterListGrouped",
  MoreCategories: "MoreCategories",
  HowMuchIsItem: "HowMuchIsItem",
  HowManyItem: "HowManyItem",
  MyItems: "MyItems",
  EditItem: "EditItem",
  NewItem: "NewItem",
  DeleteItem: "DeleteItem",
  SpentMoney: "SpentMoney",
  StockOnCredit: "StockOnCredit",
  YouOweSuppliers: "YouOweSuppliers",
  SettingsProfitTools: "SettingsProfitTools"
  ,MoMoChoice: "MoMoChoice"
  ,MoMoDirect: "MoMoDirect"
  ,PaymentSettings: "PaymentSettings"
  ,MoMoSetup: "MoMoSetup"
  ,MoMoPayment: "MoMoPayment"
  ,MoMoWaiting: "MoMoWaiting"
  ,MoMoCode: "MoMoCode"
  ,MoMoNotCompleted: "MoMoNotCompleted"
  ,BackupRestore: "BackupRestore"
  ,MyPlan: "MyPlan"
  ,PlanPayMethod: "PlanPayMethod"
  ,PlanPayCash: "PlanPayCash"
  ,PlanPayMoMo: "PlanPayMoMo"
  ,PlanPayPhone: "PlanPayPhone"
  ,PlanPaymentResult: "PlanPaymentResult"
  ,CustomerSignature: "CustomerSignature"
  ,CustomerRecordView: "CustomerRecordView"
  ,SignIn: "SignIn"
  ,ReconnectShop: "ReconnectShop"
  ,ForgotPin: "ForgotPin"
  ,ChoosePin: "ChoosePin"
  ,ConnectShop: "ConnectShop"
  ,RecoveryCode: "RecoveryCode"
  ,NotSent: "NotSent"
  ,StockArrived: "StockArrived"
  ,CountStock: "CountStock"
  ,UploadItems: "UploadItems"
  ,UploadStock: "UploadStock"
  ,ItemDeliveries: "ItemDeliveries"
  ,MoreDetails: "MoreDetails"
  ,WhatSells: "WhatSells"
  ,HowMyStockFared: "HowMyStockFared"
  ,CustomersAndSellers: "CustomersAndSellers"
  ,UndoneAndChanged: "UndoneAndChanged"
  ,StaffAndDevices: "StaffAndDevices"
  ,AddSalesperson: "AddSalesperson"
  ,StaffMember: "StaffMember"
  ,StaffPhone: "StaffPhone"
  ,AddViewer: "AddViewer"
  ,ViewerMember: "ViewerMember"
  ,AddShop: "AddShop"
  ,PriceLevels: "PriceLevels"
  ,PriceLevel: "PriceLevel"
  ,Customers: "Customers"
});

export const POS_LINKS = Object.freeze([
  { from: "HowDoYouWantToSell", action: "continue", to: "Home" },
  { from: "HowDoYouWantToSell", action: "withItems", to: "WhatDoYouSell" },
  { from: "Home", action: "sell", to: "Sell" },
  { from: "Home", action: "spentMoney", to: "SpentMoney" },
  { from: "Home", action: "collect", to: "CollectPayment" },
  { from: "Home", action: "transactions", to: "TodaysTransactions" },
  { from: "Home", action: "debtor", to: "DebtorDetail" },
  { from: "Home", action: "owed", to: "PeopleWhoOweYou" },
  // Wiring 23: the Menu is a drawer over the current page (MenuDrawer.jsx), not a route. Its rows
  // (Home, Today's transactions, My money, Items, Settings) are pushed from that page, so Back from
  // them returns to it (via: "history"); with nothing behind, Back goes Home (24, 33: Back to 22).
  // via: "drawer" = a row in the Menu drawer opened over `from` (any page with the header Menu button).
  { from: "Home", action: "menuTransactions", to: "TodaysTransactions", via: "drawer" },
  { from: "Home", action: "menuMyMoney", to: "MyMoney", via: "drawer" },
  { from: "Home", action: "menuMoreDetails", to: "MoreDetails", via: "drawer" },
  { from: "Home", action: "menuItems", to: "MyItems", via: "drawer" },
  { from: "Home", action: "menuSettings", to: "SettingsProfitTools", via: "drawer" },
  { from: "TodaysTransactions", action: "back", to: "Home", via: "history" },
  { from: "CollectPayment", action: "close", to: "Home" },
  { from: "CollectPayment", action: "payPart", to: "CollectPayPart" },
  { from: "CollectPayment", action: "received", to: "PaymentReceived" },
  { from: "CollectPayment", action: "details", to: "DebtorDetail" },
  { from: "CollectPayPart", action: "back", to: "CollectPayment" },
  { from: "CollectPayPart", action: "split", to: "SplitPayment" },
  { from: "CollectPayPart", action: "received", to: "PaymentReceived" },
  { from: "SplitPayment", action: "back", to: "CollectPayPart" },
  { from: "SplitPayment", action: "received", to: "PaymentReceived" },
  { from: "PaymentReceived", action: "undo", to: "Home" },
  { from: "PaymentReceived", action: "done", to: "Home" },
  { from: "PaymentReceived", action: "details", to: "DebtorDetail" },
  { from: "DebtorDetail", action: "back", to: "Home" },
  { from: "DebtorDetail", action: "collect", to: "CollectPayment" },
  // one_path_select_first (ITEM 27): 15 has no payment row; Next opens 55 (D9 on wide), where the payment is
  // chosen. 16 opened from 55 goes back to 55.
  { from: "Sell", action: "next", to: "ReviewAndPay" },
  { from: "Sell", action: "addItems", to: "SellWithItems" },
  { from: "Sell", action: "home", to: "Home" },
  { from: "Sell", action: "owed", to: "PeopleWhoOweYou" },
  { from: "SplitPayment", action: "owe", to: "WhoOwesYou" },
  { from: "SplitPayment", action: "done", to: "SaleRecorded" },
  { from: "SplitPayment", action: "saleBack", to: "ReviewAndPay" },
  { from: "WhoOwesYou", action: "next", to: "WhenWillTheyPay" },
  { from: "WhoOwesYou", action: "newPerson", to: "NewPerson" },
  { from: "WhenWillTheyPay", action: "installments", to: "ALittleAtATime" },
  { from: "WhenWillTheyPay", action: "save", to: "CreditSaved" },
  { from: "ALittleAtATime", action: "savePlan", to: "CreditSaved" },
  // In a split sale (flow=split), 18 and 19 return to the existing 16 (SAVECREDIT, SAVE19).
  { from: "WhenWillTheyPay", action: "saveSplit", to: "SplitPayment", via: "history" },
  { from: "ALittleAtATime", action: "saveSplit", to: "SplitPayment", via: "history" },
  // Split payment on 19 opens 27; Received returns to the existing 19.
  { from: "ALittleAtATime", action: "split", to: "SplitPayment" },
  { from: "SplitPayment", action: "installmentReceived", to: "ALittleAtATime", via: "history" },
  { from: "SellWithItems", action: "next", to: "ReviewAndPay" },
  { from: "SellWithItems", action: "setPrice", to: "HowMuchIsItem" },
  { from: "SellWithItems", action: "quantity", to: "HowManyItem" },
  { from: "SellWithItems", action: "newItem", to: "NewItem" },
  { from: "SaleRecorded", action: "done", to: "Home" },
  { from: "SaleRecorded", action: "newSale", to: "Sell" },
  { from: "ReviewAndPay", action: "back", to: "SellWithItems" },
  { from: "ReviewAndPay", action: "split", to: "SplitPayment" },
  { from: "ReviewAndPay", action: "owe", to: "WhoOwesYou" },
  { from: "ReviewAndPay", action: "done", to: "SaleRecorded" },
  { from: "ReviewAndPay", action: "momo", to: "MoMoChoice" },
  { from: "CreditSaved", action: "done", to: "Home" },
  { from: "CreditSaved", action: "details", to: "DebtorDetail" },
  { from: "CollectPayment", action: "momo", to: "MoMoChoice" },
  { from: "CollectPayPart", action: "momo", to: "MoMoChoice" },
  { from: "SplitPayment", action: "momo", to: "MoMoChoice" },
  { from: "PeopleWhoOweYou", action: "home", to: "Home" },
  { from: "PeopleWhoOweYou", action: "sell", to: "Sell" },
  { from: "PeopleWhoOweYou", action: "collect", to: "CollectPayment" },
  { from: "PeopleWhoOweYou", action: "debtor", to: "DebtorDetail" },
  { from: "PeopleWhoOweYou", action: "addDebtJourney", to: "WhoOwesYou" },
  { from: "WhoOwesYou", action: "nextManualDebt", to: "ManualDebtAmount" },
  { from: "ManualDebtAmount", action: "whenPay", to: "WhenWillTheyPay" },
  { from: "ManualDebtAmount", action: "saveInherited", to: "ManualDebtSaved" },
  { from: "WhenWillTheyPay", action: "saveManualDebt", to: "ManualDebtSaved" },
  { from: "ALittleAtATime", action: "saveManualDebt", to: "ManualDebtSaved" },
  { from: "ManualDebtSaved", action: "done", to: "PeopleWhoOweYou" },
  { from: "ManualDebtSaved", action: "details", to: "DebtorDetail" },
  { from: "MyMoney", action: "back", to: "Home", via: "history" },
  { from: "MyMoney", action: "owedToYou", to: "PeopleWhoOweYou" },
  { from: "MyMoney", action: "suppliers", to: "YouOweSuppliers" },
  { from: "MyMoney", action: "settings", to: "SettingsProfitTools" },
  { from: "MyMoney", action: "addCosts", to: "EditItem" },
  // rules_global.analysis_screens: More details (two doors), What sells, its Stock screen, and a delivery's item.
  { from: "MyMoney", action: "moreDetails", to: "MoreDetails" },
  { from: "MoreDetails", action: "back", to: "MyMoney", via: "history" },
  { from: "MoreDetails", action: "whatSells", to: "WhatSells" },
  { from: "WhatSells", action: "back", to: "MoreDetails", via: "history" },
  { from: "MoreDetails", action: "stock", to: "HowMyStockFared" },
  { from: "HowMyStockFared", action: "back", to: "MoreDetails", via: "history" },
  { from: "MoreDetails", action: "customers", to: "CustomersAndSellers" },
  { from: "CustomersAndSellers", action: "back", to: "MoreDetails", via: "history" },
  { from: "Home", action: "changes", to: "UndoneAndChanged" },
  { from: "UndoneAndChanged", action: "back", to: "Home", via: "history" },
  { from: "HowMyStockFared", action: "delivery", to: "ItemDeliveries" },
  { from: "ItemDeliveries", action: "back", to: "HowMyStockFared", via: "history" },
  { from: "NewPerson", action: "back", to: "WhoOwesYou" },
  { from: "NewPerson", action: "next", to: "WhenWillTheyPay" },
  { from: "WhatDoYouSell", action: "back", to: "HowDoYouWantToSell" },
  { from: "WhatDoYouSell", action: "continue", to: "YourStarterList" },
  { from: "WhatDoYouSell", action: "continueSeveral", to: "YourStarterListGrouped" },
  { from: "WhatDoYouSell", action: "moreCategories", to: "MoreCategories" },
  { from: "MoreCategories", action: "back", to: "WhatDoYouSell" },
  { from: "MoreCategories", action: "done", to: "WhatDoYouSell" },
  { from: "YourStarterListGrouped", action: "continueSetup", to: "Home" },
  { from: "WhatDoYouSell", action: "somethingElseOnly", to: "NewItem" },
  { from: "WhatDoYouSell", action: "skip", to: "Home" },
  { from: "YourStarterList", action: "continueSetup", to: "Home" },
  { from: "YourStarterList", action: "continueItems", to: "MyItems" },
  { from: "HowMuchIsItem", action: "back", to: "SellWithItems" },
  { from: "HowMuchIsItem", action: "save", to: "SellWithItems" },
  { from: "HowManyItem", action: "back", to: "SellWithItems" },
  { from: "HowManyItem", action: "add", to: "SellWithItems" },
  { from: "MyItems", action: "back", to: "Home", via: "history" },
  { from: "MyItems", action: "newItem", to: "NewItem" },
  { from: "MyItems", action: "starterList", to: "YourStarterList" },
  { from: "MyItems", action: "editItem", to: "EditItem" },
  { from: "MyItems", action: "stockArrived", to: "StockArrived" },
  { from: "MyItems", action: "countStock", to: "CountStock" },
  { from: "MyItems", action: "uploadItems", to: "UploadItems" },
  { from: "UploadItems", action: "back", to: "MyItems", via: "history" },
  { from: "UploadItems", action: "done", to: "MyItems" },
  { from: "StockArrived", action: "save", to: "MyItems" },
  { from: "StockArrived", action: "uploadStock", to: "UploadStock" },
  { from: "UploadStock", action: "back", to: "StockArrived", via: "history" },
  { from: "UploadStock", action: "done", to: "MyItems" },
  { from: "CountStock", action: "save", to: "MyItems" },
  { from: "EditItem", action: "delete", to: "DeleteItem" },
  { from: "EditItem", action: "deliveries", to: "ItemDeliveries" },
  { from: "EditItem", action: "save", to: "MyItems" },
  { from: "NewItem", action: "save", to: "MyItems" },
  { from: "DeleteItem", action: "keep", to: "EditItem" },
  { from: "DeleteItem", action: "confirm", to: "MyItems" },
  { from: "SpentMoney", action: "back", to: "Home" },
  { from: "SpentMoney", action: "stockOnCredit", to: "StockOnCredit" },
  { from: "SpentMoney", action: "save", to: "Home" },
  { from: "StockOnCredit", action: "back", to: "SpentMoney" },
  { from: "StockOnCredit", action: "save", to: "Home" },
  { from: "YouOweSuppliers", action: "back", to: "MyMoney" },
  // Nobody to pay: the button under the empty line; Back on Stock arrived returns to 46.
  { from: "YouOweSuppliers", action: "stockArrived", to: "StockArrived" },
  { from: "StockArrived", action: "back", to: "YouOweSuppliers", via: "history" },
  // via: "history" = Back goes to the previous screen; `to` is the usual one.
  { from: "SettingsProfitTools", action: "back", to: "Home", via: "history" },
  { from: "SettingsProfitTools", action: "momoPayments", to: "PaymentSettings" },
  { from: "SettingsProfitTools", action: "myPlan", to: "MyPlan" },
  { from: "SettingsProfitTools", action: "backup", to: "BackupRestore" },
  { from: "BackupRestore", action: "back", to: "SettingsProfitTools", via: "history" },
  { from: "PaymentSettings", action: "setup", to: "MoMoSetup" },
  { from: "PaymentSettings", action: "back", to: "SettingsProfitTools" },
  { from: "MoMoChoice", action: "direct", to: "MoMoDirect" },
  // "Always: customer sends" on 63 replaces 61 with 62.
  { from: "MoMoChoice", action: "always", to: "MoMoDirect" },
  // Phone request opens 60 until the payout account is set up, then 56.
  { from: "MoMoChoice", action: "phone", to: "MoMoSetup" },
  { from: "MoMoChoice", action: "phone", to: "MoMoPayment" },
  { from: "MoMoSetup", action: "save", to: "MoMoPayment" },
  { from: "MoMoSetup", action: "saveFromSettings", to: "PaymentSettings", via: "history" },
  // No MoMo number saved: Set up MoMo number opens 63; its Save (or Back) returns here.
  { from: "MoMoDirect", action: "setUpNumber", to: "PaymentSettings" },
  { from: "MoMoDirect", action: "confirmed", to: "SaleRecorded" },
  { from: "MoMoDirect", action: "collectionConfirmed", to: "PaymentReceived" },
  // A pick from 16, 27 or 19 returns to the existing screen (returnFromMomoPickState).
  { from: "MoMoDirect", action: "picked", to: "SplitPayment", via: "history" },
  { from: "MoMoDirect", action: "picked", to: "ALittleAtATime", via: "history" },
  { from: "MoMoPayment", action: "send", to: "MoMoWaiting" },
  { from: "MoMoPayment", action: "otp", to: "MoMoCode" },
  { from: "MoMoPayment", action: "direct", to: "MoMoDirect" },
  // via: "origin" = back to the screen that opened MoMo (55 or D9, 16, 19, 25, 26, 27); since 14 Dec 2026
  // (one_path_select_first) a sale opens MoMo from 55 / D9, not from 15. "Sell" names the sale side.
  { from: "MoMoWaiting", action: "cancel", to: "Sell", via: "origin" },
  // planned: needs the Paystack backend (no charge result exists yet).
  { from: "MoMoWaiting", action: "paystackFailure", to: "MoMoNotCompleted", planned: true },
  { from: "MoMoCode", action: "submit", to: "MoMoWaiting" },
  { from: "MoMoNotCompleted", action: "retry", to: "MoMoPayment" },
  { from: "MoMoNotCompleted", action: "payAnotherWay", to: "Sell", via: "origin" },
  { from: "MoMoNotCompleted", action: "cancelSale", to: "Home" },
  { from: "MyPlan", action: "pay", to: "PlanPayMethod" },
  { from: "PlanPayMethod", action: "cash", to: "PlanPayCash" },
  { from: "PlanPayMethod", action: "momo", to: "PlanPayMoMo" },
  { from: "PlanPayMethod", action: "phone", to: "PlanPayPhone" },
  { from: "PlanPayCash", action: "submitted", to: "PlanPaymentResult" },
  { from: "PlanPayMoMo", action: "submitted", to: "PlanPaymentResult" },
  { from: "PlanPayPhone", action: "submitted", to: "PlanPaymentResult" },
  { from: "PlanPaymentResult", action: "done", to: "MyPlan" },
  // Wiring 72 (SAVECREDIT, SIGNED): after a credit at or above the threshold is saved, 72 opens on a fresh
  // stack; Done, Skip for now and Back continue to where the save would have gone.
  { from: "WhenWillTheyPay", action: "saveSign", to: "CustomerSignature" },
  { from: "ALittleAtATime", action: "saveSign", to: "CustomerSignature" },
  { from: "ManualDebtAmount", action: "saveSign", to: "CustomerSignature" },
  { from: "SplitPayment", action: "saveSign", to: "CustomerSignature" },
  { from: "CustomerSignature", action: "signed", to: "CreditSaved" },
  { from: "CustomerSignature", action: "signed", to: "SaleRecorded" },
  { from: "CustomerSignature", action: "signed", to: "ManualDebtSaved" },
  // Get signature on 29/43 pushes 72; Done, Skip for now and Back return there.
  { from: "DebtorDetail", action: "getSignature", to: "CustomerSignature" },
  { from: "CustomerSignature", action: "signed", to: "DebtorDetail", via: "history" },
  // Wiring 73: "Show {Name} the record" on 29/43; Back and Back to shop return there.
  { from: "DebtorDetail", action: "showRecord", to: "CustomerRecordView" },
  { from: "CustomerRecordView", action: "back", to: "DebtorDetail", via: "history" },
  // Sign-in (74, 77, 78; sign-in mock 30 Nov 2026). via: "flow" = out of the sign-in screens, back to
  // the screen that opened them (leaveAuthFlowState); Home when nothing is behind them.
  { from: "SignIn", action: "back", to: "Home", via: "history" },
  { from: "SignIn", action: "forgotPin", to: "ForgotPin" },
  { from: "SignIn", action: "reconnectShop", to: "ReconnectShop" },
  { from: "ReconnectShop", action: "back", to: "SignIn", via: "history" },
  { from: "ReconnectShop", action: "reconnected", to: "Home" },
  { from: "SignIn", action: "pinChangeRequired", to: "ChoosePin" },
  { from: "SignIn", action: "signedIn", to: "Home", via: "flow" },
  { from: "ForgotPin", action: "back", to: "SignIn", via: "history" },
  { from: "ChoosePin", action: "saved", to: "Home", via: "flow" },
  // After a support reset the reply carries an owner's new recovery code: 76 first, Home after Done.
  { from: "ChoosePin", action: "savedWithNewCode", to: "RecoveryCode" },
  { from: "ForgotPin", action: "recovered", to: "RecoveryCode" },
  { from: "ConnectShop", action: "back", to: "SettingsProfitTools", via: "history" },
  { from: "ConnectShop", action: "connected", to: "RecoveryCode" },
  // Settings > New recovery code (asks for the PIN first).
  { from: "SettingsProfitTools", action: "newRecoveryCode", to: "RecoveryCode" },
  { from: "RecoveryCode", action: "done", to: "Home", via: "flow" },
  // A6: after a 77 or 78 refused because the phone is someone else’s, or whose shop could not be opened,
  // Done goes to Sign in.
  { from: "RecoveryCode", action: "doneNotSignedIn", to: "SignIn" },
  // Entry points: 21 "Already have an account? Sign in", the Home 22 notice, Settings 47 rows.
  { from: "HowDoYouWantToSell", action: "signIn", to: "SignIn" },
  { from: "Home", action: "connectShop", to: "ConnectShop" },
  // The rows of the setup card on Home (rules_global.setup_checklist); Connect my shop is the row above.
  { from: "Home", action: "setupItems", to: "MyItems" },
  { from: "Home", action: "setupMomo", to: "MoMoSetup" },
  { from: "Home", action: "setupSalesperson", to: "AddSalesperson" },
  { from: "SettingsProfitTools", action: "connectShop", to: "ConnectShop" },
  { from: "SettingsProfitTools", action: "signIn", to: "SignIn" },
  // 82 Staff and devices (owner only): from the Settings row; Back returns there.
  { from: "SettingsProfitTools", action: "staff", to: "StaffAndDevices" },
  { from: "StaffAndDevices", action: "back", to: "SettingsProfitTools", via: "history" },
  { from: "StaffAndDevices", action: "signIn", to: "SignIn" },
  // 84 Add a salesperson: added returns to 82 (popToRoute), which asks the server again.
  { from: "StaffAndDevices", action: "add", to: "AddSalesperson" },
  { from: "AddSalesperson", action: "back", to: "StaffAndDevices", via: "history" },
  { from: "AddSalesperson", action: "added", to: "StaffAndDevices", via: "history" },
  // 83 Salesperson: removed returns to 82. Move to another shop (85) waits for the shop switcher.
  { from: "StaffAndDevices", action: "member", to: "StaffMember" },
  { from: "StaffMember", action: "back", to: "StaffAndDevices", via: "history" },
  { from: "StaffAndDevices", action: "phone", to: "StaffPhone" },
  { from: "StaffPhone", action: "back", to: "StaffAndDevices", via: "history" },
  { from: "StaffPhone", action: "signIn", to: "SignIn" },
  { from: "StaffMember", action: "removed", to: "StaffAndDevices", via: "history" },
  // Add owner (view only) and his page (view_only_owner): as 84 and 83. On wide both are in the pane of Settings.
  { from: "StaffAndDevices", action: "addViewer", to: "AddViewer" },
  { from: "AddViewer", action: "back", to: "StaffAndDevices", via: "history" },
  { from: "AddViewer", action: "added", to: "StaffAndDevices", via: "history" },
  { from: "StaffAndDevices", action: "viewer", to: "ViewerMember" },
  { from: "ViewerMember", action: "back", to: "StaffAndDevices", via: "history" },
  { from: "ViewerMember", action: "removed", to: "StaffAndDevices", via: "history" },
  // Wiring 85 and 86: + Add another shop in Your shops (over the Menu or from the sidebar), and the
  // Settings row Add a shop. Back returns to Settings, or to Your shops when 86 was opened there.
  // Add shop opens the new shop on Home.
  { from: "Home", action: "addShop", to: "AddShop", via: "drawer" },
  { from: "SettingsProfitTools", action: "addShop", to: "AddShop" },
  // Price levels (owner only): the Prices row of Preferences (on wide a dialog over Settings, not a route),
  // then one level or a new one. Save and Archive return to the list.
  { from: "SettingsProfitTools", action: "prices", to: "PriceLevels" },
  { from: "PriceLevels", action: "back", to: "SettingsProfitTools", via: "history" },
  { from: "PriceLevels", action: "level", to: "PriceLevel" },
  { from: "PriceLevel", action: "back", to: "PriceLevels", via: "history" },
  { from: "Customers", action: "details", to: "DebtorDetail" },
  { from: "DebtorDetail", action: "back", to: "Customers", via: "history" },
  { from: "AddShop", action: "back", to: "SettingsProfitTools", via: "history" },
  { from: "AddShop", action: "added", to: "Home" },
  // 79 Not sent opens from the header chip Not sent (N) on any screen with the header; Home is the usual one.
  { from: "Home", action: "notSent", to: "NotSent" },
  { from: "NotSent", action: "back", to: "Home", via: "history" }
]);

// The sign-in screens (74 to 78). Leaving the flow (signed in, Done on 76) returns to the screen
// below the first of them, or Home.
export const AUTH_FLOW_ROUTES = new Set([POS_ROUTES.SignIn, POS_ROUTES.ForgotPin, POS_ROUTES.ChoosePin, POS_ROUTES.ConnectShop, POS_ROUTES.ReconnectShop, POS_ROUTES.RecoveryCode]);

export function leaveAuthFlowState(state) {
  const all = [...state.history, { current: state.current, params: state.params }];
  for (let index = all.length - 1; index >= 0; index -= 1) {
    if (!AUTH_FLOW_ROUTES.has(all[index].current)) return { ...all[index], history: state.history.slice(0, index) };
  }
  return startRouteState();
}

// 78 without a usable temporary PIN: Sign in takes its place (the Sign in behind it is reused). Sell
// stays underneath when nothing else is, so Back leads to selling.
export function signInAgainState(state, params = {}) {
  const previous = state.history.at(-1);
  if (previous?.current === POS_ROUTES.SignIn) return { current: POS_ROUTES.SignIn, params: { ...previous.params, ...params }, history: state.history.slice(0, -1) };
  const history = state.history.length ? state.history : [{ current: POS_ROUTES.Sell, params: { [START_ROOT]: true } }];
  return { current: POS_ROUTES.SignIn, params, history };
}

// A6: 76 after a refused recovery (not signed in): Done goes back to the Sign in that led to 77 (its
// screens above it closed), or, without one, to a new Sign in over what was there before the sign-in
// screens (Sell when nothing was).
export function backToSignInState(state, params = {}) {
  const at = state.history.findLastIndex((entry) => entry.current === POS_ROUTES.SignIn);
  if (at >= 0) return { current: POS_ROUTES.SignIn, params: { ...state.history[at].params, ...params }, history: state.history.slice(0, at) };
  const behind = leaveAuthFlowState(state);
  return { current: POS_ROUTES.SignIn, params, history: [...behind.history, { current: behind.current, params: behind.params }] };
}

// What Sign in opens with after Done on such a 76: its failure line (thenSignIn), or none (notSignedIn: 76
// said why). Always given, so an older line kept in the history entry never comes back.
export function recoveryDoneParams({ phone, failure = null }) {
  return { phone, failure, notice: null };
}

export function createRouteState(route = POS_ROUTES.Home, params = {}) {
  return { current: route, params, history: [] };
}

// layout_v2 point 2: the app opens on Sell, and every place that went "to the start" goes there: 20 when
// the shop has a sellable item, otherwise 15. Which one is not known here (it is a database read), so the
// start is Sell with startRoot: PosApp reads the shop and replaces it with 20 or 15 (resolveStart).
export const START_ROOT = "startRoot";

export function startRouteState(params = {}) {
  return createRouteState(POS_ROUTES.Sell, { ...params, [START_ROOT]: true });
}

export function pushRoute(state, route, params = {}) {
  return { current: route, params, history: [...state.history, { current: state.current, params: state.params }] };
}

export function replaceRoute(state, route, params = {}) {
  return { ...state, current: route, params };
}

// layout_v2 point 5 (five slots): the tab bar shows on the five roots (Home 22, Items 39, Sell 20 and 15, Owed
// 32, Money: My money 33), on 24 (Today's transactions, opened from Home) and on 25 (the Collect sheet); as the
// wiring file's bottom_bar flags say. Every other screen hides it (sale flow, forms, results, auth, setup,
// Settings, everything with a pinned bottom row). The sale in progress is in the sale-draft store, so a tab
// tap no longer has a draft to protect. There is no bar on wide screens (the sidebar).
export const BOTTOM_BAR_ROUTES = [
  POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.MyItems, POS_ROUTES.PeopleWhoOweYou, POS_ROUTES.Home,
  POS_ROUTES.MyMoney, POS_ROUTES.TodaysTransactions, POS_ROUTES.CollectPayment, POS_ROUTES.UploadItems, POS_ROUTES.UploadStock,
  POS_ROUTES.UndoneAndChanged
];

// Wiring 95 and 96: the check list of an upload has its two pinned buttons where the bar was. Only those two have the step.
export function showsBottomBar(route, params) {
  const upload = route === POS_ROUTES.UploadItems || route === POS_ROUTES.UploadStock;
  return BOTTOM_BAR_ROUTES.includes(route) && !(upload && params?.uploadStep === "check");
}

// Wiring 96 Done: My items, as after a save on 80. Lines typed on the Stock arrived it was opened from are no part of the
// file: they stay kept in 39, as with Back, so opening 80 again shows them.
export function afterStockUpload(state, itemList) {
  if (state.history.at(-1)?.current !== POS_ROUTES.StockArrived) return itemList(state);
  const kept = backRoute(backRoute(state)).params?.keptDrafts?.[POS_ROUTES.StockArrived];
  const items = withoutStockDraft(itemList(state));
  return kept ? { ...items, params: { ...items.params, keptDrafts: { ...items.params.keptDrafts, [POS_ROUTES.StockArrived]: kept } } } : items;
}

// With nothing behind the screen (a tab root, or the first screen after a reload) Back goes to Sell.
export function backRoute(state, fallback = null) {
  const previous = state.history.at(-1);
  if (!previous) return fallback ? createRouteState(fallback) : startRouteState();
  // Wiring 16 (11 Nov 2026): Back from 16 to 55 (15 before one_path_select_first, 14 Dec 2026) keeps the split
  // draft (parts, and the Owe customer and terms) in 55's route params, so Split payment can reopen it. Received MoMo never gets here:
  // Back with a locked row asks first and Leave goes to an empty 15 (PosApp backFromScreen).
  // Wide D9 (23 Nov 2026): 20 and 55 are one screen on the 20 route, so 16 opened from 20 keeps its parts too.
  let params = SPLIT_DRAFT_OPENERS.has(previous.current) && isSaleSplitHubScreen(state)
    ? { ...previous.params, splitDraft: getSplitDraft(state.params) }
    : previous.params;
  // Wiring 27 (12 Nov 2026): Back from 27 opened from 19 keeps the Cash and MoMo parts in 19's
  // route params; Split payment on 19 reopens them while Amount paid today is unchanged.
  if (previous.current === POS_ROUTES.ALittleAtATime && state.current === POS_ROUTES.SplitPayment && state.params?.installmentSplit) {
    params = { ...params, installmentSplitDraft: getInstallmentSplitDraft(state.params) };
  }
  // Wiring 27 (12 Nov 2026, same fix as 19): Back from 27 opened from 26 or from 25 (collect split)
  // keeps the Cash and MoMo parts in that screen's route params; Split payment there reopens them
  // while the amount is unchanged.
  if (isCollectSplitOpener(previous.current) && state.current === POS_ROUTES.SplitPayment && isCollectSplit(state.params ?? {})) {
    params = { ...params, collectSplitDraft: getCollectSplitDraft(state.params) };
  }
  params = keepDraftOnBack(state, params);
  params = carryCreditReasonBack(state, params);
  return { current: previous.current, params, history: state.history.slice(0, -1) };
}

// The screens that open 16 for a sale and get its parts back on Back: 55 and (wide D9) 20. 15 stays in the
// set for a draft kept before 14 Dec 2026; it no longer opens 16 (one_path_select_first).
const SPLIT_DRAFT_OPENERS = new Set([POS_ROUTES.Sell, POS_ROUTES.ReviewAndPay, POS_ROUTES.SellWithItems]);

// Wiring 18 (16 Nov 2026): the reason typed on 18 is part of the sale's draft, not of one customer's
// terms: Back hands it to the screen below (17, 34, 16, 15, Review and pay, or 20 when wide D9 opened
// Owe), so it comes back when the owner returns to 18, also with another customer (only the due choice
// is dropped then).
const CREDIT_REASON_SCREENS = new Set([POS_ROUTES.WhenWillTheyPay, POS_ROUTES.ALittleAtATime, POS_ROUTES.NewPerson, POS_ROUTES.WhoOwesYou, POS_ROUTES.SplitPayment, POS_ROUTES.Sell, POS_ROUTES.ReviewAndPay, POS_ROUTES.SellWithItems]);
function carryCreditReasonBack(state, previousParams = {}) {
  const reason = state.params?.creditReason;
  if (typeof reason !== "string" || state.params?.manualDebt) return previousParams;
  if (!CREDIT_REASON_SCREENS.has(state.current) || !CREDIT_REASON_SCREENS.has(state.history.at(-1)?.current)) return previousParams;
  if (state.current === POS_ROUTES.SplitPayment && !isSaleSplitHub(state.params ?? {})) return previousParams;
  // Phone 55 > Back > 20 stays as it was: 20 gets the reason only from a credit screen it opened (wide D9).
  if (state.current === POS_ROUTES.ReviewAndPay && state.history.at(-1)?.current === POS_ROUTES.SellWithItems) return previousParams;
  return { ...previousParams, creditReason: reason };
}

// The parts on 27 opened from 19, with the amount they split. Nothing typed: no draft.
function getInstallmentSplitDraft(params = {}) {
  const splitParts = Array.isArray(params.splitParts) ? params.splitParts : [];
  if (!splitParts.length || !Number.isSafeInteger(params.splitTotalPesewas)) return undefined;
  return { totalPesewas: params.splitTotalPesewas, splitParts, ...(params.splitSeeded === true && { seeded: true }) };
}

// 25 (Collect sheet) and 26 (Pay part) open 27 for a collection split.
function isCollectSplitOpener(route) {
  return route === POS_ROUTES.CollectPayment || route === POS_ROUTES.CollectPayPart;
}

// The parts on 27 opened from 25 or 26, with the amount they split (a MoMo part just picked on 61 is
// one of them). Nothing added: no draft.
function getCollectSplitDraft(params = {}) {
  const totalPesewas = toPesewas(params.amount ?? "");
  if (!Number.isSafeInteger(totalPesewas) || totalPesewas <= 0) return undefined;
  const splitParts = getInitialPaymentParts({ ...params, splitTotalPesewas: totalPesewas }, totalPesewas);
  // ITEM 39 (split_never_empty): the method 27 was seeded with is remembered, so the next open looks the same.
  const seedMethod = params.splitSeedMethod ? { seedMethod: params.splitSeedMethod } : {};
  if (!splitParts.length) return params.splitSeedMethod ? { totalPesewas, splitParts, ...seedMethod } : undefined;
  // ITEM 33: parts 25 or 26 filled in by itself (splitSeeded) are marked, so they are not reused (ITEM 32).
  return { totalPesewas, splitParts, ...(params.splitSeeded === true && { seeded: true }), ...seedMethod };
}

// draft_survives_trip_away (decided 12 Nov 2026): what each screen keeps in its route params while
// the owner types or chooses. Back from the screen hands these to the screen below (keptDrafts), and
// opening the same screen again in the same task puts them back (navigateState). A fresh stack (Home,
// a tab, a result screen, Leave) has no keptDrafts, so a new task starts empty.
export const KEPT_ON_BACK = Object.freeze({
  [POS_ROUTES.NewPerson]: ["newPersonName", "newPersonPhone", "newPersonGhanaCard", "newPersonLevels"],
  [POS_ROUTES.WhenWillTheyPay]: ["creditDueChoice"],
  [POS_ROUTES.MoMoSetup]: ["payoutNetwork", "payoutNumber"],
  [POS_ROUTES.MoMoPayment]: ["requestNetwork", "requestPhone"],
  [POS_ROUTES.ManualDebtAmount]: ["debtAmountText", "note", "takenOn"],
  [POS_ROUTES.StockOnCredit]: ["stockPaidNow", "stockSupplierId", "stockNewSupplier", "stockSupplierName", "stockSupplierPhone", "stockPayBy"],
  [POS_ROUTES.ALittleAtATime]: ["installmentAmount", "frequency", "startToday", "nextDueDate", "todayPaymentAmount", "paymentMethod", "momoMethod", "installmentSplitDraft", "firstPaymentParts", "splitTotalPesewas"],
  // 20: the item lines of the cart (decided 16 Nov 2026). Kept in 15's params only, never in 15's own
  // saleItems: 15 keeps its typed amount and its keypad. See restoreKeptCart. With a kept cart 15 is
  // the pay step (sell_items_first 7 and 8, 12 Dec 2026): see payStepCart.
  [POS_ROUTES.SellWithItems]: ["saleItems"],
  // 80: the delivery lines, kept in 39's params like 20's cart is in 15's.
  [POS_ROUTES.StockArrived]: ["stockLines"]
});

// 80 saved: back to My items (39) with no kept delivery, so the next one starts empty.
export function withoutStockDraft(state) {
  const { [POS_ROUTES.StockArrived]: _saved, ...keptDrafts } = state.params?.keptDrafts ?? {};
  return { ...state, params: { ...state.params, keptDrafts } };
}

// 20's kept cart has its own task key: 20 rewrites amountPesewas with the cart total, and 15's amount
// may change (or be cleared) while the cart is kept. There is one sale on 15 at a time, and a fresh
// stack (saved sale, header Home, another tab, Leave) has no kept drafts, so one key is enough.
const DRAFT_TASK_KEYS = Object.freeze({
  [POS_ROUTES.SellWithItems]: () => "sale-cart"
});

function taskKeyFor(route, params = {}) {
  return (DRAFT_TASK_KEYS[route] ?? draftTaskKey)(params);
}

const OTHER_AMOUNT_LINE = Object.freeze({ productId: null, name: "Other amount", subtitle: "From Sell", quantityMilli: QUANTITY_SCALE, unit: DEFAULT_UNIT });

// Reopening 20 from 15: the kept item lines come back and the "Other amount" line follows 15's
// CURRENT amount (changed, cleared or unchanged). A cart 15 already hands over wins.
function restoreKeptCart(params, draft) {
  if (Array.isArray(params.saleItems) && params.saleItems.length) return params;
  const amount = params.amountPesewas;
  const other = Number.isSafeInteger(amount) && amount > 0 ? [{ ...OTHER_AMOUNT_LINE, unitPricePesewas: amount }] : [];
  const saleItems = [...other, ...draft.saleItems];
  try {
    return { ...params, saleItems: normalizeSaleItems(saleItems), amountPesewas: totalSaleItemsPesewas(saleItems) };
  } catch {
    return params;
  }
}

// sell_items_first 7 and 8 (12 Dec 2026): 15 with items in the sale is the pay step. The kept item lines
// of 20 and the amount typed on 15 (as the Other amount line, when above 0) make one cart; null when no
// item is kept. A cart too large to add up has saleItems and amountPesewas null, so it cannot go on.
export function payStepCart(params = {}, typedPesewas = 0) {
  const kept = params.keptDrafts?.[POS_ROUTES.SellWithItems];
  const items = kept?.key === taskKeyFor(POS_ROUTES.SellWithItems) && Array.isArray(kept.draft?.saleItems) ? kept.draft.saleItems : [];
  if (!items.length) return null;
  const other = Number.isSafeInteger(typedPesewas) && typedPesewas > 0 ? [{ ...OTHER_AMOUNT_LINE, unitPricePesewas: typedPesewas }] : [];
  try {
    const saleItems = normalizeSaleItems([...other, ...items]);
    return { count: saleLineCount(items), saleItems, amountPesewas: totalSaleItemsPesewas(saleItems) };
  } catch {
    return { count: saleLineCount(items), saleItems: null, amountPesewas: null };
  }
}

// The same task: the same amount and customer, the same kind of flow. A different customer or
// amount starts the screen empty, as 16 does when the total changed.
function draftTaskKey(params = {}) {
  // A saved person by id; a new person (34, no id yet) by what was typed.
  const customer = params.customer?.id || (params.customer?.nameLower ?? params.customer?.name?.trim().toLowerCase() ?? null);
  return JSON.stringify([params.amountPesewas ?? null, customer, params.flow ?? null, Boolean(params.manualDebt), params.initialPaymentPesewas ?? null]);
}

function pickDraft(route, params = {}) {
  const draft = {};
  for (const key of KEPT_ON_BACK[route] ?? []) if (params[key] !== undefined) draft[key] = params[key];
  // 20 keeps only its item lines; the "Other amount" line is 15's amount and is rebuilt from it.
  if (route === POS_ROUTES.SellWithItems) {
    const items = Array.isArray(draft.saleItems) ? draft.saleItems.filter((line) => line?.productId !== null) : [];
    return items.length ? { saleItems: items } : {};
  }
  // 19's own parts are kept only when this screen took them (27 Done); a split sale's parts come from 16.
  if (route === POS_ROUTES.ALittleAtATime && (params.flow === "split" || params.paymentAlreadyMadeToday === true)) {
    delete draft.firstPaymentParts;
    delete draft.splitTotalPesewas;
  }
  // 19's own MoMo choice once received is locked and never travels in a kept draft (Back from 19
  // with it asks first and Leave drops the draft).
  if (route === POS_ROUTES.ALittleAtATime && draft.paymentMethod === "momo" && isLockedMomoRow({ paymentMethod: "momo", verification: params.verification })) {
    delete draft.paymentMethod;
    delete draft.momoMethod;
  }
  return draft;
}

function keepDraftOnBack(state, previousParams = {}) {
  const leaving = state.params ?? {};
  const kept = { ...(previousParams.keptDrafts ?? {}), ...(leaving.keptDrafts ?? {}) };
  if (KEPT_ON_BACK[state.current]) {
    const draft = pickDraft(state.current, leaving);
    if (Object.keys(draft).length) kept[state.current] = { key: taskKeyFor(state.current, leaving), draft };
    else delete kept[state.current];
  }
  // Emptied: said out loud when something was kept before, so the sale-draft store drops it too.
  if (!Object.keys(kept).length) return (previousParams.keptDrafts || leaving.keptDrafts) ? { ...previousParams, keptDrafts: {} } : previousParams;
  return { ...previousParams, keptDrafts: kept };
}

// Opening a screen again in the same task: its kept draft comes back into its params. The kept drafts
// are looked up in the new params, or on the screen it is opened from (63 opens 60 with no params).
export function withKeptDraft(route, params = {}, fromParams = {}) {
  const kept = (params.keptDrafts ?? fromParams?.keptDrafts)?.[route];
  if (!kept || kept.key !== taskKeyFor(route, params)) return params;
  if (route === POS_ROUTES.SellWithItems) return restoreKeptCart(params, kept.draft);
  return { ...params, ...kept.draft };
}

// 16's params as a draft 15 can hand back: no MoMo pick leftovers and no one-shot commit flag.
function getSplitDraft(params = {}) {
  const { commitNow: _commitNow, splitDraft: _splitDraft, ...rest } = withoutPendingMomoValues(withoutMomoPickFlags(params));
  return rest;
}

// 15 or 55 > Split payment: reopen the kept draft when its total still matches the amount;
// otherwise 16 starts again with the new total. baseParams (55 passes its own) never carry the
// kept draft itself into 16.
export function getSplitPaymentParams(sourceParams = {}, amountPesewas, saleItems, baseParams = {}) {
  const { splitDraft: _kept, ...base } = baseParams;
  const draft = sourceParams.splitDraft;
  // ITEM 32: parts the screen filled in itself are a suggestion for the method selected then, never kept.
  if (draft && draft.amountPesewas === amountPesewas && draft.splitSeeded !== true) return { ...base, ...draft, amountPesewas, saleItems };
  return { ...base, amountPesewas, saleItems };
}

// Return to the most recent history entry for `route` (that also matches `predicate`),
// merging `params` into it and dropping every screen opened after it. Returns null when
// there is no such entry. Used to go back to a hub (16, 19) instead of stacking a copy.
export function popToRoute(state, route, params = {}, predicate = () => true) {
  for (let index = state.history.length - 1; index >= 0; index -= 1) {
    const item = state.history[index];
    if (item.current === route && predicate(item.params ?? {})) {
      return { current: route, params: { ...item.params, ...params }, history: state.history.slice(0, index) };
    }
  }
  return null;
}

// SplitPayment is the sale hub (16) unless it is 27 opened from 19 or a collection split.
export function isSaleSplitHub(params = {}) {
  return !params.installmentSplit && !params.debtId;
}

// SplitPayment as 27 for a debt collection (not 27 opened from 19).
export function isCollectSplit(params = {}) {
  return Boolean(params.debtId) && !params.installmentSplit;
}

// MoMo money already received (locked MoMo parts) held by one screen's draft: the split on 16 or
// 27, or today's payment on 19 (the parts back from 27, or 19's own MoMo choice).
export function getReceivedMomoOnScreen(entry = {}) {
  const params = entry.params ?? {};
  const lockedTotal = (parts) => parts.filter(isLockedMomoRow).reduce((total, part) => total + part.amountPesewas, 0);
  if (entry.current === POS_ROUTES.ALittleAtATime) {
    const single = params.paymentMethod === "momo" && isLockedMomoRow({ paymentMethod: "momo", verification: params.verification }) &&
      Number.isSafeInteger(params.momoConfirmedPesewas) ? params.momoConfirmedPesewas : 0;
    // Parts kept from 27 after Back (wiring 27): a received MoMo part there stays locked and asks too.
    const keptSplit = Array.isArray(params.installmentSplitDraft?.splitParts) ? params.installmentSplitDraft.splitParts : [];
    return lockedTotal(getCarriedPaymentParts(params)) + single + lockedTotal(keptSplit);
  }
  // Parts kept on 25 or 26 after Back from 27 (collect split): a received MoMo part there asks too.
  if (isCollectSplitOpener(entry.current)) {
    return lockedTotal(Array.isArray(params.collectSplitDraft?.splitParts) ? params.collectSplitDraft.splitParts : []);
  }
  if (entry.current !== POS_ROUTES.SplitPayment || params.installmentSplit) return 0;
  return lockedTotal(Array.isArray(params.splitParts) ? params.splitParts : []);
}

// Wiring 16 / MOMO16 (11 Nov 2026): MoMo money already received held in a draft (16, 27), whether
// that screen is the current one or below it. Leaving the draft with it asks first. The most recent
// screen holding it counts (a later screen may carry the same parts).
export function getReceivedMomoInDraft(state) {
  const entries = [...(state.history ?? []), { current: state.current, params: state.params }];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const amount = getReceivedMomoOnScreen(entries[index]);
    if (amount > 0) return amount;
  }
  return 0;
}

export function isSaleSplitHubScreen(state) {
  return state.current === POS_ROUTES.SplitPayment && isSaleSplitHub(state.params ?? {});
}

// Back (on-screen or phone) from a screen holding received MoMo leaves its draft: it asks first, and
// Leave drops the whole draft. Returns where Leave goes (a sale starts again on an empty 15, a
// collection goes Home), or null when Back is an ordinary Back.
export function getLeaveOnBackRoute(state) {
  // 19 in flow=split only carries 16's parts: Back returns to the draft on 16, it does not leave it.
  if (state.current === POS_ROUTES.ALittleAtATime && state.params?.flow === "split") return null;
  if (getReceivedMomoOnScreen(state) <= 0) return null;
  if (isSaleSplitHubScreen(state)) return POS_ROUTES.Sell;
  // 19 in a sale (15 > Owe) starts again on an empty 15; 19 for a debt added by hand goes Home.
  if (state.current === POS_ROUTES.ALittleAtATime && !state.params?.manualDebt) return POS_ROUTES.Sell;
  return POS_ROUTES.Home;
}

const MOMO_FLOW_ROUTES = new Set(["MoMoChoice", "MoMoDirect", "MoMoSetup", "MoMoPayment", "MoMoWaiting", "MoMoCode", "MoMoNotCompleted"]);

// The origin is the screen that opened the MoMo flow (momoFrom): the entry just before the
// trailing run of MoMo screens. That still works when "Always" on 63 skipped 61 (K12).
// Used by 57 Cancel request (CANCELMOMO) and 59 Pay another way (PAYOTHER).
export function returnToMomoOrigin(state) {
  let originIndex = state.history.length - 1;
  while (originIndex >= 0 && MOMO_FLOW_ROUTES.has(state.history[originIndex].current)) originIndex -= 1;
  if (originIndex === state.history.length - 1 || originIndex < 0) return null;
  const origin = state.history[originIndex];
  // Wiring 15: back on 15, pending MoMo values are removed so an old amount can never come back.
  // one_path_select_first 5 (ITEM 25): the same on 55 and on D9 (wide 20/55), now that MoMo starts there.
  const strip = [POS_ROUTES.Sell, POS_ROUTES.ReviewAndPay, POS_ROUTES.SellWithItems].includes(origin.current);
  const params = strip ? withoutPendingMomoValues(withoutMomoPickFlags(origin.params)) : origin.params;
  return { current: origin.current, params, history: state.history.slice(0, originIndex) };
}

// Pick-only flags must not leak into later screens (E4).
function withoutMomoPickFlags(params = {}) {
  const { pickOnly: _pickOnly, returnRoute: _returnRoute, confirmAtDone: _confirmAtDone, ...rest } = params;
  return rest;
}

// The values a MoMo pick leaves behind. On 16 and 27 they are merged into splitParts and removed;
// 19 keeps its own (it shows the chosen method on its button).
function withoutPendingMomoValues(params = {}) {
  const { pendingMomoAmountPesewas: _pending, momoRowAmountPesewas: _rowAmount, momoMethod: _method, verification: _verification, reference: _reference, ...rest } = params;
  return rest;
}

// Return from a MoMo pick (61/62) to the screen that asked for it (16, 19, 27).
export function returnFromMomoPickState(state, details = {}) {
  const target = details.returnRoute;
  if (!target) return state;
  const isSplitHub = target === POS_ROUTES.SplitPayment;
  const settle = (params) => (isSplitHub ? withoutPendingMomoValues(withoutMomoPickFlags(params)) : withoutMomoPickFlags(params));
  const cleanDetails = isSplitHub
    ? { ...settle(details), splitParts: applyMomoPick(details) }
    : withoutMomoPickFlags(details);
  const popped = popToRoute(state, target, cleanDetails);
  if (popped) return { ...popped, params: settle(popped.params) };
  // Target not in history: drop the trailing MoMo screens so Back cannot reach them again.
  const history = [...state.history];
  while (history.length && MOMO_FLOW_ROUTES.has(history.at(-1).current)) history.pop();
  return { current: target, params: settle({ ...state.params, ...cleanDetails }), history };
}

// Screens that show a finished save. Opening one starts a fresh stack, so Back (on-screen or the
// phone's) can never return into the sale, debt or collection that was just saved.
export const RESULT_ROUTES = Object.freeze([POS_ROUTES.SaleRecorded, POS_ROUTES.CreditSaved, POS_ROUTES.PaymentReceived, POS_ROUTES.ManualDebtSaved]);

// One in-app navigation (PosApp navigate): Home resets, a result screen starts a fresh stack,
// anything else is pushed. (The Menu drawer is not navigation and never comes here.)
export function navigateState(state, route, params = {}) {
  if (route === POS_ROUTES.Home) return createRouteState(POS_ROUTES.Home);
  // layout_v2 points 9 and 11 (V2-4): Sale recorded 30 in VIEW MODE (Details on the strip, a row on 24) is not a
  // result: it is pushed on the screen that opened it, so its Done and Back return there.
  if (route === POS_ROUTES.SaleRecorded && params.viewSaleId) return pushRoute(state, route, params);
  if (RESULT_ROUTES.includes(route)) return createRouteState(route, params);
  // 72 right after a save (it carries where the save goes next) starts a fresh stack like a result
  // screen; 72 from Get signature on 29/43 is pushed, so Back returns there.
  if (route === POS_ROUTES.CustomerSignature && params.next?.route) return createRouteState(route, params);
  return pushRoute(state, route, withKeptDraft(route, params, state.params));
}

// Wide D9 on the 55 route (wiring 20 "Wide keyboard": the window was widened while 55 was open). The
// screen is 20 and 55 together, so its Back (and the Other amount tile) is 20's Back: to the screen below
// 20 (15), with the cart as it is now, kept by the usual kept-draft rule. Anything else is a plain Back.
export function backFromCombinedSale(state) {
  const previous = state.history.at(-1);
  if (state.current !== POS_ROUTES.ReviewAndPay || previous?.current !== POS_ROUTES.SellWithItems) return backRoute(state);
  const { amountPesewas, saleItems } = state.params ?? {};
  const on20 = { current: POS_ROUTES.SellWithItems, params: { ...previous.params, amountPesewas, saleItems }, history: state.history.slice(0, -1) };
  return backRoute(on20);
}

// The items screen may have opened directly from Home or a tab. Give the
// keypad the same kept cart that Back would carry if 15 had opened 20.
export function amountFromItems(state) {
  if (state.current === POS_ROUTES.ReviewAndPay) state = combinedSaleOn20(state);
  if (state.history.at(-1)?.current === POS_ROUTES.Sell) return backRoute(state);
  // Opened from the sidebar, it still is: the keypad is the same Sell page.
  const opened = state.params?.[VIA_SIDEBAR] === true ? { [VIA_SIDEBAR]: true } : {};
  return replaceRoute(state, POS_ROUTES.Sell, keepDraftOnBack(state, opened));
}

// A cart change on D9 on the 55 route also goes to the 20 below it, so narrowing the window back to
// the phone and pressing Back on 55 shows the same cart on 20.
export function updateCombinedSaleParams(state, patch = {}) {
  const next = replaceRoute(state, state.current, { ...state.params, ...patch });
  const previous = state.history.at(-1);
  if (state.current !== POS_ROUTES.ReviewAndPay || previous?.current !== POS_ROUTES.SellWithItems || !("saleItems" in patch)) return next;
  const synced = { ...previous, params: { ...previous.params, amountPesewas: patch.amountPesewas, saleItems: patch.saleItems } };
  return { ...next, history: [...state.history.slice(0, -1), synced] };
}

// Screens whose on-screen Back goes to the start (Sell, layout_v2 point 12) rather than one step back: Owed (32).
// Today's transactions is not one: Back returns to the page it was opened on. Nor is the Collect sheet (25):
// closing it leaves the screen under it (rules_global.device_back_key point 2).
const BACK_TO_HOME = new Set([POS_ROUTES.PeopleWhoOweYou]);

// wide_layout (21 Nov 2026): a sidebar tap pushes its destination over the page it was opened on (the
// draft stays there), and marks it with this param. Back from such a screen returns to that page, also
// on Owed, whose Back otherwise goes Home. On the phone only My money's See who and See list set it
// (wiring 33 BACK FROM OWED AND SUPPLIERS); the Menu and the Owed tab never do.
export const VIA_SIDEBAR = "viaSidebar";

// bottom_bar_today (20 Dec 2026): set on 24 when it was opened by its own tab. As a tab destination it has no
// Back button; opened from Home it keeps it.
export const VIA_TAB = "viaTab";

export function backGoesHome(state) {
  return BACK_TO_HOME.has(state.current) && state.params?.[VIA_SIDEBAR] !== true;
}

// The screen below the one showing, with what came before it.
export function screenBelow(state) {
  const below = state.history.at(-1);
  return below ? { current: below.current, params: below.params ?? {}, history: state.history.slice(0, -1) } : null;
}

// 15, 20 and 55 are one page on wide screens (Sell), so the sidebar's Sell row is the page showing on each of them.
const SELL_PAGE = new Set([POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.ReviewAndPay]);
export function isSidebarPageShowing(state, target) {
  return target === state.current || (target === POS_ROUTES.Sell && SELL_PAGE.has(state.current));
}

// rules_global.wide_v2 H, the one rule for Back on wide screens (ScreenHeader follows it, PageBackContext): Back only
// when the page was reached from another page, never on a page opened from the sidebar or on the first page. The
// sign-in screens have no sidebar rows to leave by, so they keep the Back they give themselves.
export function wideBackShown(state) {
  if (AUTH_FLOW_ROUTES.has(state.current)) return true;
  let page = state;
  if (SELL_PAGE.has(page.current)) while (SELL_PAGE.has(page.history.at(-1)?.current)) page = screenBelow(page);
  return page.history.length > 0 && page.params?.[VIA_SIDEBAR] !== true;
}

// Set by the setup card on Home on every screen it opens.
export const FROM_SETUP = "fromSetup";

// The phone's Items is a tab, without Back (sweep_30b point 22), except when the setup card on Home opened it: Back then
// returns to Home (rules_global.items_page point 5). Its tab opens it afresh, without the mark.
export function phoneItemsBackShown(state) {
  return state.current === POS_ROUTES.MyItems && state.params?.[FROM_SETUP] === true && state.history.length > 0;
}

// rules_global.wide_v2 H, the marked row: the sidebar row (its route) of the section each screen belongs to. FROM_BELOW:
// a step used by more than one section belongs to the screen that opened it. null: a screen without sidebar rows.
const FROM_BELOW = "below";
const SIDE_SECTIONS = Object.freeze({
  Home: "Home", SpentMoney: "Home", StockOnCredit: "Home", UndoneAndChanged: "Home",
  Sell: "Sell", SellWithItems: "Sell", ReviewAndPay: "Sell", HowMuchIsItem: "Sell", HowManyItem: "Sell", CreditSaved: "Sell",
  // 59 is always a sale (its button is Cancel sale), whatever it was opened on (sweep_30b point 50).
  MoMoNotCompleted: "Sell",
  PeopleWhoOweYou: "PeopleWhoOweYou", DebtorDetail: "PeopleWhoOweYou", ManualDebtAmount: "PeopleWhoOweYou", ManualDebtSaved: "PeopleWhoOweYou",
  CollectPayPart: "PeopleWhoOweYou", PaymentReceived: "PeopleWhoOweYou", CustomerRecordView: "PeopleWhoOweYou",
  TodaysTransactions: "TodaysTransactions",
  MyMoney: "MyMoney", YouOweSuppliers: "MyMoney",
  MoreDetails: "MoreDetails", WhatSells: "MoreDetails", HowMyStockFared: "MoreDetails", CustomersAndSellers: "MoreDetails",
  MyItems: "MyItems", EditItem: "MyItems", NewItem: "MyItems", DeleteItem: "MyItems", CountStock: "MyItems", UploadItems: "MyItems", UploadStock: "MyItems",
  YourStarterList: "MyItems", YourStarterListGrouped: "MyItems",
  SettingsProfitTools: "SettingsProfitTools", BackupRestore: "SettingsProfitTools", MyPlan: "SettingsProfitTools", PlanPayMethod: "SettingsProfitTools",
  PlanPayCash: "SettingsProfitTools", PlanPayMoMo: "SettingsProfitTools", PlanPayPhone: "SettingsProfitTools", PlanPaymentResult: "SettingsProfitTools",
  StaffAndDevices: "SettingsProfitTools", AddSalesperson: "SettingsProfitTools", StaffMember: "SettingsProfitTools", StaffPhone: "SettingsProfitTools",
  AddViewer: "SettingsProfitTools", ViewerMember: "SettingsProfitTools",
  AddShop: "SettingsProfitTools", ConnectShop: "SettingsProfitTools", RecoveryCode: "SettingsProfitTools",
  PriceLevels: "SettingsProfitTools", PriceLevel: "SettingsProfitTools",
  Customers: "Customers",
  WhoOwesYou: FROM_BELOW, NewPerson: FROM_BELOW, WhenWillTheyPay: FROM_BELOW, ALittleAtATime: FROM_BELOW,
  MoMoChoice: FROM_BELOW, MoMoDirect: FROM_BELOW, MoMoPayment: FROM_BELOW, MoMoWaiting: FROM_BELOW, MoMoCode: FROM_BELOW,
  PaymentSettings: FROM_BELOW, MoMoSetup: FROM_BELOW, StockArrived: FROM_BELOW, ItemDeliveries: FROM_BELOW, NotSent: FROM_BELOW,
  CollectPayment: FROM_BELOW, CustomerSignature: FROM_BELOW, SplitPayment: FROM_BELOW, SaleRecorded: FROM_BELOW,
  HowDoYouWantToSell: null, WhatDoYouSell: null, MoreCategories: null, SignIn: null, ReconnectShop: null, ForgotPin: null, ChoosePin: null
});
export { SIDE_SECTIONS };

export function sideSection(state) {
  const { current, params = {} } = state;
  const below = screenBelow(state);
  // 72 right after a save has nothing below: it belongs to the screen the save goes on to.
  if (current === POS_ROUTES.CustomerSignature && params.next?.route) return sideSection({ current: params.next.route, params: params.next.params ?? {}, history: [] });
  // 16 is a sale; 27 is a debt being collected, or a step of 19.
  if (current === POS_ROUTES.SplitPayment && !params.installmentSplit) return params.debtId ? POS_ROUTES.PeopleWhoOweYou : POS_ROUTES.Sell;
  // 30 just saved is a sale; looked at again (view mode) it belongs to the page it was opened on.
  if (current === POS_ROUTES.SaleRecorded && !params.viewSaleId) return POS_ROUTES.Sell;
  // 60 and 63 are Settings pages, except as a step of a MoMo payment.
  if (current === POS_ROUTES.PaymentSettings || current === POS_ROUTES.MoMoSetup) {
    const step = below && (MOMO_FLOW_ROUTES.has(below.current) || below.current === POS_ROUTES.PaymentSettings);
    return step ? sideSection(below) : POS_ROUTES.SettingsProfitTools;
  }
  // 29 and 43 opened by See details on Customers stay in that section.
  if (current === POS_ROUTES.DebtorDetail && below?.current === POS_ROUTES.Customers) return POS_ROUTES.Customers;
  const section = SIDE_SECTIONS[current];
  if (section !== FROM_BELOW) return section ?? null;
  return below ? sideSection(below) : null;
}

// The phone's back button: exactly what the screen's own Back does (the BACK rule). Nothing behind
// a screen other than Sell means Sell. wide: Back is always to the page it was opened from (wide_v2 H and I).
export function phoneBackState(state, { wide = false } = {}) {
  if (!wide && backGoesHome(state)) return startRouteState();
  // 72: the phone back is Skip for now (SIGNED).
  if (state.current === POS_ROUTES.CustomerSignature) return signedState(state);
  return backRoute(state);
}

// SIGNED (wiring 72): Done, Skip for now or Back. After a save, on to where the save would have gone
// (31, 30 or 31 after a split, ManualDebtSaved), a fresh stack with 72 dropped. Opened by Get signature
// on 29/43: back to that screen.
export function signedState(state) {
  const next = state.params?.next;
  if (state.current === POS_ROUTES.CustomerSignature && next?.route && POS_ROUTES[next.route]) {
    return navigateState(state, next.route, next.params ?? {});
  }
  return backRoute(state);
}

// Wide D9 is one screen on the 20 route: opening 55 on a wide window replaces that entry with 20, so
// Back never lands on a screen identical to the one left. When 20 sits right below, 55's cart and
// split parts fold into it and the duplicate entry goes. Anything but 55 is returned as it is.
export function combinedSaleOn20(state) {
  if (state.current !== POS_ROUTES.ReviewAndPay) return state;
  const previous = state.history.at(-1);
  if (previous?.current === POS_ROUTES.SellWithItems) {
    return { ...state, current: POS_ROUTES.SellWithItems, params: { ...previous.params, ...state.params }, history: state.history.slice(0, -1) };
  }
  return replaceRoute(state, POS_ROUTES.SellWithItems, state.params);
}
