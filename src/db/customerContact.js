import { updateCustomerProfile } from "./debtLedger.js";

export async function saveCustomerContact({
  customerId,
  name,
  // No default: a phone that is not given is kept as saved (an untouched field, small_fixes_221).
  phone,
  ghanaCardNumber = "",
  priceLevelId,
  allowedPriceLevelIds,
  now = Date.now()
}) {
  const customer = await updateCustomerProfile({
    customerId,
    name,
    phone,
    ghanaCardNumber,
    priceLevelId,
    allowedPriceLevelIds,
    now
  });
  return {
    customerId: customer.id,
    name: customer.name,
    phone: customer.phone,
    ghanaCardNumber: customer.ghanaCardNumber
  };
}
