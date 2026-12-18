import {
  type ExperimentalThreadContextCardProps,
  experimental_ThreadContextCardRow as Row,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { useState } from "react";

export function CommitAction({ threadId, environment }: ExperimentalThreadContextCardProps) {
  const sdk = useSdk();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  if (!environment) return null;
  return (
    <Row
      icon="GitCommit"
      label={
        pending
          ? "Sending request…"
          : error
            ? "Could not send request — retry"
            : "Ask agent to commit"
      }
      title="Ask the agent to inspect changes and create a local commit"
      disabled={pending}
      onClick={() => {
        setPending(true);
        setError(false);
        void sdk.threads
          .send({
            threadId,
            mode: "queue-if-active",
            input: [
              {
                type: "text",
                mentions: [],
                text: "Проверь незакоммиченные изменения в рабочем окружении этого треда и создай локальный Git-коммит. Соблюдай инструкции репозитория и запускай необходимые проверки. Не отправляй изменения в удалённый репозиторий. Если состав коммита неоднозначен, уточни его перед коммитом.",
              },
            ],
          })
          .catch(() => setError(true))
          .finally(() => setPending(false));
      }}
    />
  );
}
