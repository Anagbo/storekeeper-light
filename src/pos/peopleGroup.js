// One file of the build, loaded when one of these screens is opened (lazyScreens.jsx): who owes and who is owed. Owed, a
// person’s page, collecting, a debt that is not a sale, the record shown to a customer, suppliers, money spent and the
// Customers screen.
export { default as CustomerRecordView } from "./CustomerRecordView.jsx";
export { default as Customers } from "./CustomersScreen.jsx";
export { CollectPayment, CollectPayPart, CollectSplitPayment, DebtorDetail, PaymentReceived } from "./DebtCollection.jsx";
export { ManualDebtAmount, ManualDebtSaved } from "./ManualDebtScreens.jsx";
export { default as PeopleWhoOweYou } from "./OwedScreens.jsx";
export { SpentMoney, StockOnCredit, YouOweSuppliers } from "./SupplierScreens.jsx";
