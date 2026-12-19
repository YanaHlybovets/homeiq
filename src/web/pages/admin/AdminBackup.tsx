import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api.ts";
import { FormStatus } from "../../components/Form.tsx";

/** Saves a Blob as a file through a temporary link. */
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function AdminBackup() {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="backup-title">
      <h2 id="backup-title">{t("backup.title")}</h2>
      <ExportCard />
      <ImportCard />
      <p className="field-hint">{t("backup.timeTravel")}</p>
    </section>
  );
}

function ExportCard() {
  const { t } = useTranslation();
  const [saved, setSaved] = useState<string | null>(null);
  const exp = useMutation({
    mutationFn: api.exportBackup,
    onSuccess: ({ blob, filename }) => {
      download(blob, filename);
      setSaved(filename);
    },
  });
  return (
    <div className="card form">
      <h3>{t("backup.exportTitle")}</h3>
      <p>{t("backup.exportIntro")}</p>
      <ul className="plain-list">
        <li>{t("backup.fileJson")}</li>
        <li>{t("backup.fileCsv")}</li>
      </ul>
      <FormStatus error={exp.error} success={saved ? t("backup.exported", { file: saved }) : null} />
      <div className="actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={exp.isPending}
          onClick={() => {
            setSaved(null);
            exp.mutate();
          }}
        >
          {exp.isPending ? t("backup.exporting") : t("backup.exportButton")}
        </button>
      </div>
    </div>
  );
}

function ImportCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const inputId = useId();
  const [file, setFile] = useState<File | null>(null);
  const imp = useMutation({
    mutationFn: (f: File) => api.importBackup(f),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const done = imp.data?.imported;
  return (
    <form
      className="card form"
      aria-labelledby={`${inputId}-title`}
      onSubmit={(e) => {
        e.preventDefault();
        if (file) imp.mutate(file);
      }}
    >
      <h3 id={`${inputId}-title`}>{t("backup.importTitle")}</h3>
      <p>{t("backup.importIntro")}</p>
      <div className="field">
        <label htmlFor={inputId}>{t("backup.chooseFile")}</label>
        {/* The browser's own file button speaks the browser's language and can't wrap;
            the real input stays focusable but hidden, and this label opens it. */}
        <div className="file-pick">
          <input
            id={inputId}
            className="file-input"
            type="file"
            accept=".zip,.json,application/zip,application/json"
            aria-describedby={`${inputId}-name`}
            onChange={(e) => {
              imp.reset();
              setFile(e.target.files?.[0] ?? null);
            }}
          />
          <label htmlFor={inputId} className="btn" aria-hidden="true">
            {t("backup.pickButton")}
          </label>
          <span id={`${inputId}-name`} className="file-name">
            {file ? file.name : t("backup.noFile")}
          </span>
        </div>
      </div>
      <FormStatus
        error={imp.error}
        success={done ? t("backup.imported", { flats: done.flats, services: done.flat_services, entries: done.entries, readings: done.readings }) : null}
      />
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={!file || imp.isPending}>
          {imp.isPending ? t("backup.importing") : t("backup.importButton")}
        </button>
      </div>
    </form>
  );
}
