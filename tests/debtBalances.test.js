import assert from "node:assert/strict";
import { test } from "node:test";
import { getLargestUnpaidBalances } from "../src/utils/debtBalances.js";

test("aggregates unpaid balances by person id and returns only the top three", () => {
  const balances = getLargestUnpaidBalances([
    { id: "1", customerId: "kofi", customer_name: " Kofi Abanga ", amountPesewas: 1000, phone: "", ghanaCardNumber: "GHA-123456789-0" },
    { id: "2", customerId: "kofi", customerName: "kofi abanga", amountPesewas: 2500, phone: "0241234567" },
    { id: "3", customerId: "ama", customer_name: "Ama Mensah", amountPesewas: 2000 },
    { id: "4", customerId: "yaw", customerName: "Yaw Boateng", amountPesewas: 1500 },
    { id: "5", customerId: "esi", customerName: "Esi Owusu", amountPesewas: 1000 }
  ]);

  assert.deepEqual(balances, [
    { id: "kofi", customerName: "Kofi Abanga", phone: "0241234567", ghanaCardNumber: "GHA-123456789-0", amountPesewas: 3500 },
    { id: "ama", customerName: "Ama Mensah", phone: "", ghanaCardNumber: "", amountPesewas: 2000 },
    { id: "yaw", customerName: "Yaw Boateng", phone: "", ghanaCardNumber: "", amountPesewas: 1500 }
  ]);
});

test("two people with the same name are two balances", () => {
  const balances = getLargestUnpaidBalances([
    { id: "1", customerId: "ama-1", customerName: "Ama", amountPesewas: 3000 },
    { id: "2", customerId: "ama-2", customerName: "Ama", amountPesewas: 1000 }
  ]);
  assert.deepEqual(balances.map((balance) => [balance.id, balance.amountPesewas]), [["ama-1", 3000], ["ama-2", 1000]]);
});

test("keeps unnamed debt records separate and supports legacy debt fields", () => {
  const balances = getLargestUnpaidBalances([
    { id: "legacy-1", total_owed: 200 },
    { id: "legacy-2", total_owed: 300 }
  ]);

  assert.deepEqual(balances, [
    { id: "unnamed:legacy-2", customerName: "Unnamed customer", phone: "", ghanaCardNumber: "", amountPesewas: 300 },
    { id: "unnamed:legacy-1", customerName: "Unnamed customer", phone: "", ghanaCardNumber: "", amountPesewas: 200 }
  ]);
});

test("includes the active installment schedule in grouped customer balances", () => {
  const [balance] = getLargestUnpaidBalances([
    {
      id: "installment-1",
      customerId: "ama",
      customerName: "Ama Mensah",
      amountPesewas: 5000,
      isInstallmentPlan: true,
      installmentAmount: 2500,
      frequency: "weekly",
      nextDueDate: "2026-05-08",
      installmentsRemaining: 2,
      totalInstallments: 4
    }
  ]);

  assert.deepEqual(balance, {
    id: "ama",
    customerName: "Ama Mensah",
    phone: "",
    ghanaCardNumber: "",
    amountPesewas: 5000,
    isInstallmentPlan: true,
    installmentAmount: 2500,
    frequency: "weekly",
    nextDueDate: "2026-05-08",
    installmentsRemaining: 2,
    totalInstallments: 4
  });
});
