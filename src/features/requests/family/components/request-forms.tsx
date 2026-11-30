"use client";

import { useActionState } from "react";
import { Field, Form, FormError, SubmitButton, Textarea, fieldError } from "@/components/ui";
import { HiddenFields } from "@/features/intake/components/hidden-fields";
import type { Locale } from "@/i18n";
import { requestCopy } from "../copy";
import { fieldsOnly } from "./form-state";
import { answerAction } from "../server/actions";

/** The family's answer to the organization's question. */
export function AnswerForm({ requestId, locale }: { requestId: string; locale: Locale }) {
  const t = requestCopy(locale);
  const [state, action, pending] = useActionState(answerAction, null);
  return (
    <Form action={action} noValidate className="space-y-4">
      <HiddenFields values={{ draft: requestId, lang: locale }} />
      <FormError state={state} message={fieldsOnly(state)} locale={locale} title={t.errors.title} fieldLabels={{ answer: t.request.answerLabel }} />
      <Field label={t.request.answerLabel} hint={t.request.answerHint} id="answer" error={fieldError(state, "answer")} locale={locale}>
        <Textarea name="answer" rows={4} maxLength={2000} />
      </Field>
      <SubmitButton pending={pending} pendingText={t.request.answering} size="lg" fullWidth>
        {t.request.answer}
      </SubmitButton>
    </Form>
  );
}
