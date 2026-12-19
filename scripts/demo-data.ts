// Realistic DEMO data for the live app (portfolio and trying the UI): three Kyiv
// flats, two years of bills (2025-01 … 2026-12), seasonal consumption, Kyiv-like
// tariffs with a few price changes, almost everything paid, the latest month partly unpaid.
// The addresses and numbers are made up. Created through the API, so every amount
// is calculated by the app itself. Deterministic: the same data every run.
//
// Usage: npm run dev, then  node scripts/seed-demo.ts http://localhost:5173

import type { Call } from "./sample-data.ts";

function rng(seed: number) {
  let s = seed;
  return (min: number, max: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return min + (s % (max - min + 1));
  };
}

const LAST = "2026-12";
const months: string[] = [];
for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) months.push(`${y}-${String(m).padStart(2, "0")}`);

/** Winter needs more light and warm water: 1.0 in summer … ~1.35 in December/January. */
const season = (m: string) => [1.35, 1.3, 1.15, 1.05, 0.95, 0.85, 0.8, 0.85, 0.95, 1.05, 1.2, 1.35][Number(m.slice(5)) - 1]!;
/** Heating is billed October … April; the amount follows the cold. */
const HEATING: Record<number, number> = { 1: 1.0, 2: 0.92, 3: 0.7, 4: 0.28, 10: 0.22, 11: 0.75, 12: 0.97 };

export async function seedDemo(call: Call) {
  const kinds: { id: number; code: string }[] = await call("GET", "/bill-kinds");
  const kind = (code: string) => kinds.find((k) => k.code === code)!.id;
  const rand = rng(2026);

  const flat = async (name: string, address: string, notes?: string) => (await call("POST", "/flats", { name, address, notes })).id as number;
  const svc = async (flatId: number, code: string, extra: object = {}) =>
    (await call("POST", "/services", { flat_id: flatId, bill_kind_id: kind(code), ...extra })).id as number;
  const meter = async (service: number, label: string, initial: object, serial?: string) =>
    (await call("POST", "/meters", { flat_service_id: service, label, installed_on: "2024-12-31", serial_number: serial, ...initial })).id as number;
  const tariff = (service: number, zone: string, uah: number, from: string) =>
    call("POST", "/tariffs", { flat_service_id: service, zone, price_e4: Math.round(uah * 10_000), effective_from: from });

  /** Paid a week or two after the check, except the newest bills. */
  const paidFor = (m: string, day: number, unpaid = false) => {
    if (unpaid) return {};
    const d = Math.min(28, day + rand(5, 12));
    return { is_paid: true, paid_on: `${m}-${String(d).padStart(2, "0")}` };
  };
  const entry = (service: number, m: string, day: number, body: object, opts: { unpaid?: boolean; comment?: string } = {}) =>
    call("POST", "/entries", {
      flat_service_id: service,
      checked_on: `${m}-${String(day).padStart(2, "0")}`,
      ...body,
      ...paidFor(m, day, opts.unpaid),
      ...(opts.comment ? { comment: opts.comment } : {}),
    });
  const r = (meterId: number, zone: string, value: number) => ({ meter_id: meterId, zone, value_milli: Math.round(value) });

  // ------------------------------------------------------------ flats and services
  const obolon = await flat("Оболонь", "просп. Володимира Івасюка, 14, кв. 87", "Особовий рахунок ОСББ: 0871");
  const mama = await flat("Квартира мами", "вул. Ярославська, 8, кв. 5");
  const pozniaky = await flat("Позняки", "вул. Драгоманова, 31, кв. 112", "Здається в оренду, комуналку платимо самі");

  // Оболонь: two water meters per pipe, day/night electricity, heating, ОСББ, internet.
  const oCold = await svc(obolon, "cold_water", { notes: "Київводоканал, особовий рахунок 1234567" });
  const oColdK = await meter(oCold, "Кухня", { initial_single_milli: 214_350 }, "ХВ-0458812");
  const oColdB = await meter(oCold, "Ванна", { initial_single_milli: 301_120 }, "ХВ-0458820");
  const oHot = await svc(obolon, "hot_water", { notes: "Київтеплоенерго" });
  const oHotK = await meter(oHot, "Кухня", { initial_single_milli: 98_640 }, "ГВ-1120931");
  const oHotB = await meter(oHot, "Ванна", { initial_single_milli: 156_200 }, "ГВ-1120935");
  const oEl = await svc(obolon, "electricity", { notes: "Yasno, двозонний лічильник" });
  const oElM = await meter(oEl, "Основний", { initial_day_milli: 18_420_000, initial_night_milli: 7_915_000 }, "NIK 2303-4471");
  const oHeat = await svc(obolon, "heating");
  const oOsbb = await svc(obolon, "osbb", { notes: "ОСББ «Івасюка 14»" });
  const oNet = await svc(obolon, "internet", { custom_name: "Інтернет (Воля)" });

  // Квартира мами: one meter per pipe, single-rate electricity, heating, waste, internet.
  const mCold = await svc(mama, "cold_water");
  const mColdM = await meter(mCold, "Основний", { initial_single_milli: 512_780 });
  const mHot = await svc(mama, "hot_water");
  const mHotM = await meter(mHot, "Основний", { initial_single_milli: 233_410 });
  const mEl = await svc(mama, "electricity", { calc_method: "meter_single" });
  const mElM = await meter(mEl, "Основний", { initial_single_milli: 24_310_000 });
  const mHeat = await svc(mama, "heating");
  const mWaste = await svc(mama, "waste_removal");
  const mNet = await svc(mama, "internet", { custom_name: "Інтернет (Київстар)" });

  // Позняки: rented out; water, light, ОСББ.
  const pCold = await svc(pozniaky, "cold_water");
  const pColdM = await meter(pCold, "Основний", { initial_single_milli: 88_120 });
  const pEl = await svc(pozniaky, "electricity", { calc_method: "meter_single" });
  const pElM = await meter(pEl, "Основний", { initial_single_milli: 9_870_000 });
  const pOsbb = await svc(pozniaky, "osbb", { custom_name: "ОСББ «Драгоманова 31»" });

  // ------------------------------------------------------------ tariffs (made up, Kyiv-like)
  for (const s of [oCold, mCold, pCold]) {
    await tariff(s, "single", 30.17, "2024-12-01");
    await tariff(s, "single", 33.48, "2025-08-01");
  }
  for (const s of [oHot, mHot]) {
    await tariff(s, "single", 99.89, "2024-12-01");
    await tariff(s, "single", 107.4, "2026-01-01");
  }
  await tariff(oEl, "day", 4.32, "2024-12-01");
  await tariff(oEl, "night", 2.16, "2024-12-01");
  await tariff(oEl, "day", 4.8, "2026-05-01");
  await tariff(oEl, "night", 2.4, "2026-05-01");
  for (const s of [mEl, pEl]) {
    await tariff(s, "single", 4.32, "2024-12-01");
    await tariff(s, "single", 4.8, "2026-05-01");
  }

  // ------------------------------------------------------------ two years of bills
  const v = {
    oColdK: 214_350, oColdB: 301_120, oHotK: 98_640, oHotB: 156_200, oDay: 18_420_000, oNight: 7_915_000,
    mCold: 512_780, mHot: 233_410, mEl: 24_310_000, pCold: 88_120, pEl: 9_870_000,
  };
  /** Electricity meters show whole kWh; water meters show litres (0.001 m³). */
  const add = (k: keyof typeof v, min: number, max: number, factor = 1) => {
    const step = k === "oDay" || k === "oNight" || k === "mEl" || k === "pEl" ? 1000 : 1;
    v[k] += Math.round((rand(min, max) * factor) / step) * step;
  };

  for (const m of months) {
    const last = m === LAST;
    const s = season(m);
    const heat = HEATING[Number(m.slice(5))];
    const year2026 = m >= "2026-01";

    // Оболонь, readings on the 2nd-4th
    const oDay = 2 + rand(0, 2);
    add("oColdK", 2_100, 3_400);
    add("oColdB", 3_000, 4_800);
    await entry(oCold, m, oDay, { readings: [r(oColdK, "single", v.oColdK), r(oColdB, "single", v.oColdB)] }, { unpaid: last });
    add("oHotK", 900, 1_700, s);
    add("oHotB", 1_600, 2_900, s);
    await entry(oHot, m, oDay, { readings: [r(oHotK, "single", v.oHotK), r(oHotB, "single", v.oHotB)] }, { unpaid: last });
    add("oDay", 150_000, 210_000, s);
    add("oNight", 70_000, 105_000, s);
    await entry(oEl, m, oDay, { readings: [r(oElM, "day", v.oDay), r(oElM, "night", v.oNight)] }, {
      comment: m === "2026-05" ? "Новий тариф з травня: 4,80 / 2,40 грн" : undefined,
    });
    if (heat) {
      const kop = Math.round((year2026 ? 318_000 : 296_000) * heat) + rand(-2_000, 2_000) * 10;
      await entry(oHeat, m, 12, { amount_kop: kop }, { unpaid: last, comment: m === "2025-10" ? "Опалення увімкнули 21 жовтня" : undefined });
    }
    await entry(oOsbb, m, 15, { amount_kop: year2026 ? 81_530 : 74_250 }, { unpaid: last });
    await entry(oNet, m, 1, { amount_kop: m >= "2025-09" ? 30_000 : 25_000 }, {
      comment: m === "2025-09" ? "Воля підняла ціну до 300 грн" : undefined,
    });

    // Квартира мами, readings on the 5th-7th
    const mDay = 5 + rand(0, 2);
    add("mCold", 2_400, 3_600);
    await entry(mCold, m, mDay, { readings: [r(mColdM, "single", v.mCold)] }, { unpaid: last });
    add("mHot", 1_100, 2_000, s);
    await entry(mHot, m, mDay, { readings: [r(mHotM, "single", v.mHot)] }, { unpaid: last });
    add("mEl", 95_000, 140_000, s);
    await entry(mEl, m, mDay, { readings: [r(mElM, "single", v.mEl)] }, { comment: m === "2025-02" ? "Багато світла: відключення, працював зарядний пристрій" : undefined });
    if (heat) {
      const kop = Math.round((year2026 ? 246_000 : 228_000) * heat) + rand(-2_000, 2_000) * 10;
      await entry(mHeat, m, 12, { amount_kop: kop }, { unpaid: last });
    }
    await entry(mWaste, m, 10, { amount_kop: year2026 ? 10_380 : 9_240 });
    await entry(mNet, m, 1, { amount_kop: 22_500 });

    // Позняки, readings on the 8th
    add("pCold", 3_500, 5_200);
    await entry(pCold, m, 8, { readings: [r(pColdM, "single", v.pCold)] }, { unpaid: last });
    add("pEl", 140_000, 230_000, s);
    await entry(pEl, m, 8, { readings: [r(pElM, "single", v.pEl)] }, { unpaid: last || m === "2026-11" });
    await entry(pOsbb, m, 15, { amount_kop: year2026 ? 92_800 : 86_400 }, { unpaid: last });
  }
  return { obolon, mama, pozniaky };
}
