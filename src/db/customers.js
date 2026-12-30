import { db } from "./db.js";
import { addThing, updateThing } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";
import { createId, isRecordId } from "../lib/ids.js";

// nameLower is a search aid only (target-data-model.md section 4): never a key. Two people may share
// a name; a person is always found by id.
export function normalizeCustomerName(name) {
  return name.trim().toLowerCase();
}

// The person a record is about. With a customerId: that person (an error when no such person is
// saved). Without one: a new person, always, even when someone with the same name exists; the app
// asks first (rules_global.duplicate_person) and the answer decides which id is passed here.
// An existing person keeps their name (renaming is updateCustomerProfile); a phone or Ghana Card
// number given here is saved on them when it is new. priceLevelId and allowedPriceLevelIds (the person's
// price levels, from 34) are only for a new person: an existing one's change in updateCustomerProfile.
export async function upsertCustomer({
  customerId,
  name = "",
  phone = "",
  ghanaCardNumber = "",
  replaceGhanaCardNumber = false,
  priceLevelId,
  allowedPriceLevelIds,
  now = Date.now()
}, database = db) {
  const cleanPhone = phone.trim();
  const cleanGhanaCardNumber = ghanaCardNumber.trim().toUpperCase();

  if (customerId) {
    const customer = await database.customers.get(customerId);
    if (!customer) throw new Error("The customer could not be found.");
    const changes = {};
    if (cleanPhone && cleanPhone !== (customer.phone ?? "")) changes.phone = cleanPhone;
    const nextCard = replaceGhanaCardNumber ? cleanGhanaCardNumber : cleanGhanaCardNumber || customer.ghanaCardNumber || "";
    if (nextCard !== (customer.ghanaCardNumber ?? "")) changes.ghanaCardNumber = nextCard;
    if (!Object.keys(changes).length) return customer;
    changes.updatedAt = now;
    await updateThing(database.customers, customer.id, changes);
    return { ...customer, ...changes };
  }

  const cleanName = name.trim();
  if (!cleanName) return null;
  const newCustomer = {
    id: createId(),
    name: cleanName,
    nameLower: normalizeCustomerName(cleanName),
    phone: cleanPhone,
    ghanaCardNumber: cleanGhanaCardNumber,
    totalDebtPesewas: 0,
    ...(isRecordId(priceLevelId) && { priceLevelId }),
    ...(Array.isArray(allowedPriceLevelIds) && { allowedPriceLevelIds: allowedPriceLevelIds.filter(isRecordId) }),
    createdAt: now,
    updatedAt: now
  };
  await addThing(database.customers, newCustomer);
  return newCustomer;
}

// A person saved by itself, from Customers or the customer sheet of Sell. A person made with a credit sale or a debt
// belongs to that save and its right.
export async function saveCustomer(person) {
  assertCan("manage_customers");
  return upsertCustomer(person);
}
