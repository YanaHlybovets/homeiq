// Accessible form building blocks: every input has a visible <label>, errors are
// linked with aria-describedby and announced, and everything is at least 48 px tall.
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiRequestError } from "../api.ts";

interface FieldProps {
  label: string;
  hint?: string;
  error?: string | null;
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode;
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {error && (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

type InputProps = { label: string; hint?: string; error?: string | null } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "id">;

export function TextInput({ label, hint, error, ...rest }: InputProps) {
  return <Field label={label} hint={hint} error={error}>{(a) => <input type="text" {...a} {...rest} />}</Field>;
}

/** Decimal number typed as text, so both "," and "." work; parsed on submit with money.ts. */
export function DecimalInput({ label, hint, error, ...rest }: InputProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(a) => <input type="text" inputMode="decimal" autoComplete="off" {...a} {...rest} />}
    </Field>
  );
}

export function DateInput({ label, hint, error, ...rest }: InputProps) {
  return <Field label={label} hint={hint} error={error}>{(a) => <input type="date" {...a} {...rest} />}</Field>;
}

export function TextArea({ label, hint, error, ...rest }: { label: string; hint?: string; error?: string | null } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "id">) {
  return <Field label={label} hint={hint} error={error}>{(a) => <textarea rows={3} {...a} {...rest} />}</Field>;
}

export function Select({
  label,
  hint,
  error,
  options,
  ...rest
}: { label: string; hint?: string; error?: string | null; options: { value: string; label: string }[] } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "id">) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(a) => (
        <select {...a} {...rest}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function Checkbox({ label, ...rest }: { label: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "id" | "type">) {
  const id = useId();
  return (
    <div className="checkbox">
      <input type="checkbox" id={id} {...rest} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** Turns an API error into a sentence in the user's language, never a raw code. */
export function useErrorText() {
  const { t } = useTranslation();
  return (err: unknown): string => {
    if (err instanceof ApiRequestError) {
      if (err.code === "validation_error") return t("errors.validation_error");
      return t(`errors.${err.code}`, { defaultValue: t("errors.generic"), ...err.body });
    }
    return t("errors.generic");
  };
}

/** The message for one field from a validation error, if any. */
export function useFieldError(err: unknown) {
  const { t } = useTranslation();
  return (path: string): string | null => {
    if (!(err instanceof ApiRequestError)) return null;
    const issue = err.issues.find((i) => i.path === path);
    return issue ? t(`issues.${issue.code}`, { defaultValue: t("issues.invalid") }) : null;
  };
}

/** Live region for save confirmations and errors. */
export function FormStatus({ error, success }: { error?: unknown; success?: string | null }) {
  const errorText = useErrorText();
  return (
    <div aria-live="polite" className="form-status">
      {error ? <p className="notice notice--error" role="alert">{errorText(error)}</p> : null}
      {!error && success ? <p className="notice notice--ok">✓ {success}</p> : null}
    </div>
  );
}
