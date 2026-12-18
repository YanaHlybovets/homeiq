import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ZONES_BY_METHOD, type Zone } from "../../../shared/calc.ts";
import { parsePriceE4 } from "../../../shared/money.ts";
import type { FlatService, Tariff } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { DateInput, DecimalInput, FormStatus, Select, useFieldError } from "../../components/Form.tsx";
import { serviceName, today, useFormat, useLocale } from "../../format.ts";

export function TariffsSection({ service }: { service: FlatService }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const [adding, setAdding] = useState(false);
  const zones = ZONES_BY_METHOD[service.calc_method];

  return (
    <section className="subsection" aria-label={`${t("tariffs.title")}: ${serviceName(service, locale)}`}>
      <h4>{t("tariffs.title")}</h4>
      {zones.map((z) => (
        <ZoneTariffs key={z} service={service} zone={z} showZone={zones.length > 1} />
      ))}
      <p className="field-hint">{t("tariffs.historyHint")}</p>
      {adding ? (
        <TariffForm service={service} zones={zones} onDone={() => setAdding(false)} />
      ) : (
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          + {t("tariffs.add")}
        </button>
      )}
    </section>
  );
}

function ZoneTariffs({ service, zone, showZone }: { service: FlatService; zone: Zone; showZone: boolean }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const list = service.tariffs.filter((x) => x.zone === zone); // newest first
  const now = today();
  const currentId = list.find((x) => x.effective_from <= now)?.id;

  if (list.length === 0) return <p className="notice notice--warn">{showZone ? `${t(`zones.${zone}`)}: ` : ""}{t("tariffs.none")}</p>;
  // A wrapping list rather than a table: a table can't shrink below its longest
  // words, which at the largest text size on a phone is wider than the screen.
  return (
    <div className="tariff-zone">
      {showZone && <p className="row-title">{t(`zones.${zone}`)}</p>}
      <ul className="tariff-list" aria-label={showZone ? t(`zones.${zone}`) : t("tariffs.title")}>
        {list.map((x) => (
          <TariffRow key={x.id} tariff={x} service={service} current={x.id === currentId} />
        ))}
      </ul>
    </div>
  );
}

function TariffRow({ tariff, service, current }: { tariff: Tariff; service: FlatService; current: boolean }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.deleteTariff(tariff.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["flat-services", service.flat_id] }),
  });
  const price = fmt.price(tariff.price_e4, service.unit);
  const date = fmt.date(tariff.effective_from);

  return (
    <li className="tariff-row">
      <span className="tariff-when">
        {t("tariffs.effectiveFrom")} {date}
        {current && <strong> · {t("tariffs.current")}</strong>}
      </span>
      <span className="tariff-price">{price}</span>
      <span className="tariff-action">
        {!tariff.deletable ? (
          <span className="field-hint">{t("tariffs.inUse")}</span>
        ) : confirming ? (
          <div className="confirm" role="group" aria-label={t("tariffs.deleteConfirm", { price, date })}>
            <span>{t("tariffs.deleteConfirm", { price, date })}</span>
            <button type="button" className="btn btn--danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
              {t("common.confirmDelete")}
            </button>
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </button>
            <FormStatus error={remove.error} />
          </div>
        ) : (
          <button type="button" className="btn" onClick={() => setConfirming(true)} aria-label={`${t("common.delete")}: ${price}, ${date}`}>
            {t("common.delete")}
          </button>
        )}
      </span>
    </li>
  );
}

function TariffForm({ service, zones, onDone }: { service: FlatService; zones: readonly Zone[]; onDone: () => void }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const qc = useQueryClient();
  const [zone, setZone] = useState<Zone>(zones[0]!);
  const [price, setPrice] = useState("");
  const [from, setFrom] = useState(today());
  const [badNumber, setBadNumber] = useState(false);
  const create = useMutation({
    mutationFn: (priceE4: number) => api.createTariff({ flat_service_id: service.id, zone, price_e4: priceE4, effective_from: from }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["flat-services", service.flat_id] });
      onDone();
    },
  });
  const fieldError = useFieldError(create.error);

  return (
    <form
      className="form subform"
      aria-label={t("tariffs.add")}
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = parsePriceE4(price);
        setBadNumber(parsed === null);
        if (parsed !== null) create.mutate(parsed);
      }}
    >
      <h5>{t("tariffs.add")}</h5>
      {zones.length > 1 && (
        <Select label={t("tariffs.zone")} value={zone} onChange={(e) => setZone(e.target.value as Zone)} options={zones.map((z) => ({ value: z, label: t(`zones.${z}`) }))} />
      )}
      <DecimalInput
        label={t("tariffs.price", { unit: fmt.unit(service.unit) })}
        hint={t("tariffs.priceHint")}
        value={price}
        onChange={(e) => setPrice(e.target.value)}
        required
        error={badNumber ? t("issues.number") : fieldError("price_e4")}
      />
      <DateInput label={t("tariffs.effectiveFrom")} value={from} onChange={(e) => setFrom(e.target.value)} required error={fieldError("effective_from")} />
      <FormStatus error={create.error} />
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={create.isPending}>
          {t("common.save")}
        </button>
        <button type="button" className="btn" onClick={onDone}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
