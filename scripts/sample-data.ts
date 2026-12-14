// Two years of realistic sample data (2025-01 … 2026-12), created through the API.
// Used by the statistics tests and, via seed-sample.ts, to fill a local copy.
// Deterministic: the same calls every run.

export type Call = (method: string, path: string, body?: unknown) => Promise<any>;

/** Small deterministic random numbers (LCG), so the sample is the same every time. */
function rng(seed: number) {
  let s = seed;
  return (min: number, max: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return min + (s % (max - min + 1));
  };
}

const months = Array.from({ length: 24 }, (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);

export async function seedSample(call: Call): Promise<{ flatA: number; flatB: number; archived: number }> {
  const kinds: { id: number; code: string }[] = await call("GET", "/bill-kinds");
  const kind = (code: string) => kinds.find((k) => k.code === code)!.id;
  const rand = rng(42);
  const paidUntil = "2026-10"; // older entries are paid, recent ones not

  const flatA = (await call("POST", "/flats", { name: "Оболонь", address: "просп. Оболонський, 1" })).id;
  const flatB = (await call("POST", "/flats", { name: "Квартира мами", address: "вул. Січових Стрільців, 5" })).id;
  const old = (await call("POST", "/flats", { name: "Стара квартира" })).id;

  const svc = async (flat: number, code: string, extra: object = {}) => (await call("POST", "/services", { flat_id: flat, bill_kind_id: kind(code), ...extra })).id;
  const meter = async (service: number, label: string, initial: object) =>
    (await call("POST", "/meters", { flat_service_id: service, label, installed_on: "2024-12-31", ...initial })).id;
  const tariff = (service: number, zone: string, priceE4: number, from: string) =>
    call("POST", "/tariffs", { flat_service_id: service, zone, price_e4: priceE4, effective_from: from });

  // Flat A: cold water with two meters, day/night electricity, ОСББ.
  const cold = await svc(flatA, "cold_water");
  const kitchen = await meter(cold, "Кухня", { initial_single_milli: 120_500 });
  const bath = await meter(cold, "Ванна", { initial_single_milli: 80_000 });
  await tariff(cold, "single", 250_000, "2024-12-01");
  await tariff(cold, "single", 301_700, "2025-07-01");
  const el = await svc(flatA, "electricity");
  const elMeter = await meter(el, "Основний", { initial_day_milli: 1_000_000, initial_night_milli: 500_000 });
  await tariff(el, "day", 43_200, "2024-12-01");
  await tariff(el, "night", 21_600, "2024-12-01");
  await tariff(el, "day", 48_000, "2026-01-01");
  await tariff(el, "night", 24_000, "2026-01-01");
  const osbb = await svc(flatA, "osbb");

  // Flat B: single-rate electricity with its own name, internet.
  const light = await svc(flatB, "electricity", { custom_name: "Світло", calc_method: "meter_single" });
  const lightMeter = await meter(light, "Основний", { initial_single_milli: 2_000_000 });
  await tariff(light, "single", 43_200, "2024-12-01");
  const net = await svc(flatB, "internet", { custom_name: "Інтернет (Воля)" });

  // An archived flat with entries: statistics must leave it out.
  const oldNet = await svc(old, "internet");

  const v = { kitchen: 120_500, bath: 80_000, day: 1_000_000, night: 500_000, light: 2_000_000 };
  const paid = (m: string) => (m <= paidUntil ? { is_paid: true, paid_on: `${m}-25` } : {});
  let deleteMe = 0;

  for (const m of months) {
    v.kitchen += rand(2_000, 4_500);
    v.bath += rand(2_500, 5_500);
    await call("POST", "/entries", {
      flat_service_id: cold,
      checked_on: `${m}-05`,
      readings: [
        { meter_id: kitchen, zone: "single", value_milli: v.kitchen },
        { meter_id: bath, zone: "single", value_milli: v.bath },
      ],
      ...paid(m),
    });
    // A second cold-water check in March 2026 (several entries in one month are allowed).
    if (m === "2026-03") {
      v.kitchen += 1_000;
      v.bath += 1_200;
      await call("POST", "/entries", {
        flat_service_id: cold,
        checked_on: `${m}-28`,
        readings: [
          { meter_id: kitchen, zone: "single", value_milli: v.kitchen },
          { meter_id: bath, zone: "single", value_milli: v.bath },
        ],
        comment: "Повторна перевірка",
      });
    }
    v.day += rand(120_000, 220_000);
    v.night += rand(40_000, 90_000);
    await call("POST", "/entries", {
      flat_service_id: el,
      checked_on: `${m}-05`,
      readings: [
        { meter_id: elMeter, zone: "day", value_milli: v.day },
        { meter_id: elMeter, zone: "night", value_milli: v.night },
      ],
      ...paid(m),
    });
    await call("POST", "/entries", { flat_service_id: osbb, checked_on: `${m}-20`, amount_kop: rand(85_000, 95_000), ...paid(m) });

    v.light += rand(80_000, 160_000);
    await call("POST", "/entries", { flat_service_id: light, checked_on: `${m}-07`, readings: [{ meter_id: lightMeter, zone: "single", value_milli: v.light }], ...paid(m) });
    const n = await call("POST", "/entries", { flat_service_id: net, checked_on: `${m}-01`, amount_kop: 25_000, ...paid(m) });
    if (m === "2026-05") deleteMe = n.entry.id;

    await call("POST", "/entries", { flat_service_id: oldNet, checked_on: `${m}-01`, amount_kop: 19_900 });
  }
  await call("DELETE", `/entries/${deleteMe}`); // deleted entries don't count
  await call("PATCH", `/flats/${old}`, { archived: true });
  return { flatA, flatB, archived: old };
}
