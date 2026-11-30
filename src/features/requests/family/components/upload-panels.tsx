"use client";

/**
 * File uploads on a family's request: the invoice, quote or receipt (wizard step 4, or while answering a question),
 * and the receipt after approval (with the amount it shows). Each file goes to the request's upload route on its own,
 * with progress and a plain-language error; the page's list of files is refreshed after each upload.
 */
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Alert, Field, FileDropzone, Form, FormError, MoneyInput, RadioGroup, SubmitButton, type DropzoneFile, type FileRejection } from "@/components/ui";
import type { Locale } from "@/i18n";
import { getDictionary } from "@/i18n";
import { requestCopy } from "../copy";

type DocumentKindChoice = "invoice" | "quote" | "receipt" | "other";

interface Outcome {
  status: number;
  body: unknown;
}

function post(url: string, body: FormData, onProgress: (f: number) => void): Promise<Outcome> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.response as unknown });
    xhr.onerror = () => resolve({ status: 0, body: null });
    xhr.onabort = () => resolve({ status: 0, body: null });
    xhr.send(body);
  });
}

/** The message to show for an upload answer, or null when it worked. */
export function uploadError(outcome: Outcome, locale: Locale): string | null {
  const d = getDictionary(locale).errors;
  if (outcome.status === 0) return d.network;
  const body = outcome.body && typeof outcome.body === "object" ? (outcome.body as Record<string, unknown>) : null;
  if (body?.ok === true && outcome.status >= 200 && outcome.status < 300) return null;
  const error = body?.error && typeof body.error === "object" ? (body.error as Record<string, unknown>) : null;
  if (typeof error?.message === "string" && error.message.trim()) return error.message;
  if (outcome.status === 413) return d.files.tooLarge;
  return requestCopy(locale).errors.generic;
}

interface Row extends DropzoneFile {
  file: File;
  kind: DocumentKindChoice;
}

export interface DocumentUploadProps {
  requestId: string;
  locale: Locale;
  /** The kind chosen at first: "receipt" when the family already paid, else "invoice". */
  defaultKind: DocumentKindChoice;
  accept: string;
  maxSizeBytes: number;
  maxFiles: number;
}

export function DocumentUpload({ requestId, locale, defaultKind, accept, maxSizeBytes, maxFiles }: DocumentUploadProps) {
  const t = requestCopy(locale);
  const d = t.documents;
  const router = useRouter();
  const [kind, setKind] = useState<DocumentKindChoice>(defaultKind);
  const [rows, setRows] = useState<Row[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const counter = useRef(0);
  const url = `/family/requests/${encodeURIComponent(requestId)}/documents?lang=${locale}`;
  const update = (id: string, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const upload = async (row: Row) => {
    update(row.id, { status: "uploading", progress: 0, error: undefined });
    const body = new FormData();
    body.set("kind", row.kind);
    body.set("lang", locale);
    body.set("file", row.file, row.file.name);
    const outcome = await post(url, body, (p) => update(row.id, { progress: p }));
    const error = uploadError(outcome, locale);
    if (error) {
      update(row.id, { status: "error", error, progress: undefined });
      return;
    }
    // The page's list of files shows it from now on.
    setRows((list) => list.filter((r) => r.id !== row.id));
    router.refresh();
  };

  const onFilesAdded = (files: File[]) => {
    setNotice(null);
    const added = files.map((file): Row => {
      counter.current += 1;
      return { id: `doc-${counter.current}`, name: file.name, sizeBytes: file.size, status: "queued", file, kind, detail: d.kinds[kind] };
    });
    setRows((list) => [...list, ...added]);
    for (const row of added) void upload(row);
  };

  const onFilesRejected = (rejections: Array<FileRejection<File>>) => {
    const e = getDictionary(locale).errors.files;
    const reasons = [...new Set(rejections.map((r) => r.reason))].map((r) => (r === "too_large" ? e.tooLarge : r === "empty" ? e.empty : r === "too_many" ? e.tooMany : e.type));
    setNotice(`${rejections.map((r) => r.file.name).join(", ")}: ${reasons.join(" ")}`);
  };

  return (
    <div className="space-y-5">
      <Field label={d.kindLegend} as="group" id="kind" locale={locale}>
        <RadioGroup name="kind" value={kind} onChange={(v) => setKind(v as DocumentKindChoice)} options={(Object.keys(d.kinds) as DocumentKindChoice[]).map((k) => ({ value: k, label: d.kinds[k] }))} />
      </Field>
      <div aria-live="polite">
        {notice ? (
          <Alert tone="warning" role="alert">
            {notice}
          </Alert>
        ) : null}
      </div>
      <FileDropzone
        files={rows}
        onFilesAdded={onFilesAdded}
        onFilesRejected={onFilesRejected}
        onRetry={(id) => {
          const row = rows.find((r) => r.id === id);
          if (row) void upload(row);
        }}
        onRemove={(id) => setRows((list) => list.filter((r) => r.id !== id || r.status === "uploading"))}
        accept={accept}
        maxSizeBytes={maxSizeBytes}
        maxFiles={maxFiles}
        capture
        hint={d.dropHint}
        locale={locale}
        labels={{ filesHeading: d.uploading }}
      />
    </div>
  );
}

export interface ReceiptUploadProps {
  requestId: string;
  locale: Locale;
  accept: string;
  maxSizeBytes: number;
}

/** One receipt and the amount it shows, sent together. */
export function ReceiptUpload({ requestId, locale, accept, maxSizeBytes }: ReceiptUploadProps) {
  const t = requestCopy(locale);
  const r = t.request;
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [error, setError] = useState<{ message: string; fields?: Record<string, string> } | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    const fields: Record<string, string> = {};
    if (amount === null || amount <= 0) fields.amountCents = t.errors.fields.amountCents!;
    if (!file) fields.file = t.errors.fields.file!;
    if (Object.keys(fields).length > 0) {
      setError({ message: t.errors.title, fields });
      return;
    }
    setPending(true);
    setError(null);
    const body = new FormData();
    body.set("amountCents", String(amount));
    body.set("lang", locale);
    body.set("file", file!, file!.name);
    const outcome = await post(`/family/requests/${encodeURIComponent(requestId)}/receipt?lang=${locale}`, body, () => undefined);
    setPending(false);
    const message = uploadError(outcome, locale);
    if (message) {
      setError({ message });
      return;
    }
    setDone(true);
    setFile(null);
    router.refresh();
  };

  return (
    <Form action={() => submit()} noValidate className="space-y-4">
      <FormError message={error?.message} fields={error?.fields} locale={locale} title={t.errors.title} fieldLabels={{ amountCents: r.receiptAmount, file: r.receiptFile }} fieldIds={{ file: "receipt-file" }} />
      {done ? (
        <Alert tone="success" role="status">
          {r.receiptSent}
        </Alert>
      ) : null}
      <Field label={r.receiptAmount} id="amountCents" error={error?.fields?.amountCents} locale={locale}>
        <MoneyInput onValueChange={setAmount} size="lg" />
      </Field>
      <FileDropzone
        id="receipt-file"
        files={file ? [{ id: "receipt", name: file.name, sizeBytes: file.size, status: "queued" }] : []}
        onFilesAdded={(files) => setFile(files[0] ?? null)}
        onRemove={() => setFile(null)}
        accept={accept}
        maxSizeBytes={maxSizeBytes}
        maxFiles={1}
        multiple={false}
        capture
        hint={t.documents.dropHint}
        locale={locale}
      />
      <SubmitButton pending={pending} pendingText={r.receiptUploading} size="lg" fullWidth>
        {r.receiptUpload}
      </SubmitButton>
    </Form>
  );
}
