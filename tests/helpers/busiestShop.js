// The shop behind the card Busiest days and hours (busiestTimesEdge, stripsEdge). Runs in the page (withEdgeApp seeds).
// In the 8 whole weeks before this one: 1,200 sales on the last Wednesday at 17:00, 300 on the Saturday before it at
// 08:00, one on each other weekday of the first week but Sunday, at 12:00.
export async function seedBusiest() {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const today = new Date();
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const time = (daysBack, hour) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - daysBack, hour).getTime();
  let number = 0;
  const sales = (count, createdAt) => Array.from({ length: count }, () => {
    number += 1;
    return {
      id: `sale-${number}`, shopId, deviceId: "seed-device", actorId: "u-1", v: 1, type: "sale", createdAt, updatedAt: createdAt,
      amountPesewas: 500, total_amount: 500, payment_method: "cash", paymentType: "cash", cashReceivedPesewas: 500, momoReceivedPesewas: 0,
      customer_name: "", customer_phone: "", items_json: "[]", note: ""
    };
  });
  await db.transactions.bulkAdd([
    ...sales(1_200, time(5, 17)), ...sales(300, time(9, 8)), ...[56, 55, 53, 52].flatMap((daysBack) => sales(1, time(daysBack, 12)))
  ]);
}
