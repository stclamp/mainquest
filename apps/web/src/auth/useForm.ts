import { useState, type ChangeEvent, type SubmitEvent } from "react";

type Values = Record<string, string>;
type FieldErrors<V> = Partial<Record<keyof V & string, string>>;

/** What a submit can answer besides success. */
export type Refusal<V> = { field: keyof V & string; text: string } | { text: string };

interface Schema {
  safeParse(values: unknown):
    | { success: true; data: unknown }
    | {
        success: false;
        error: { issues: { path: PropertyKey[] }[] };
      };
}

interface UseFormOptions<V extends Values> {
  initial: V;
  schema: Schema;
  /** The text for a field that fails the schema. */
  invalid: (field: keyof V & string) => string;
  /** The text for a failure nobody planned for, such as a dropped connection. */
  failure: string;
  onSubmit: (values: V) => Promise<Refusal<V> | undefined>;
  /** The text to show after a success. */
  success?: string;
}

export function useForm<V extends Values>({
  initial,
  schema,
  invalid,
  failure,
  onSubmit,
  success,
}: UseFormOptions<V>) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors<V>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(form: HTMLFormElement) {
    const focusField = (name: string) => {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement) field.focus();
    };

    setMessage(undefined);
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      const names = new Set(parsed.error.issues.map((issue) => String(issue.path[0])));
      // Follows the order on screen, which the schema's issues need not.
      const failed = Object.keys(values).filter((name) => names.has(name));
      setErrors(Object.fromEntries(failed.map((name) => [name, invalid(name)])) as FieldErrors<V>);
      if (failed[0] !== undefined) focusField(failed[0]);
      return;
    }

    setErrors({});
    setBusy(true);
    try {
      const refusal = await onSubmit(values);
      if (!refusal) {
        setMessage(success);
      } else if ("field" in refusal) {
        setErrors({ [refusal.field]: refusal.text } as FieldErrors<V>);
        focusField(refusal.field);
      } else {
        setMessage(refusal.text);
      }
    } catch {
      setMessage(failure);
    } finally {
      setBusy(false);
    }
  }

  return {
    values,
    busy,
    message,
    setValues,
    field: (name: keyof V & string) => {
      return {
        name,
        value: values[name],
        error: errors[name],
        onChange: (event: ChangeEvent<HTMLInputElement>) => {
          setValues({ ...values, [name]: event.target.value });
        },
      };
    },
    onSubmit: (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!busy) void submit(event.currentTarget);
    },
  };
}
