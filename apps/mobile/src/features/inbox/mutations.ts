import { useMutation } from "@tanstack/react-query";
import type { CreateInboxInput, InboxApi, UpdateInboxInput } from "@ega/api-client";
import type { InboxConversionResponse, InboxMutationResponse } from "@ega/contracts/inbox";

import { getApiClient, unwrapApiResult } from "../../lib/api";

/** Mutations never retry: a retried write can duplicate server state. */
export const INBOX_MUTATION_RETRY = 0;

export type InvalidationKeys = readonly (readonly unknown[])[];

export const INBOX_INVALIDATION_KEYS: InvalidationKeys = [["inbox"]];
/** Conversion creates a task too, so both caches go stale. */
export const INBOX_CONVERT_INVALIDATION_KEYS: InvalidationKeys = [["inbox"], ["tasks"]];

async function invalidateKeys(keys: InvalidationKeys): Promise<void> {
  // Lazy so unit tests can import this module without a native runtime.
  const { queryClient } = await import("../../lib/query-client");
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

export function inboxMutationOptions<TData, TInput>(
  mutationFn: (input: TInput) => Promise<TData>,
  invalidationKeys: InvalidationKeys = INBOX_INVALIDATION_KEYS,
) {
  return {
    mutationFn,
    retry: INBOX_MUTATION_RETRY,
    onSettled: () => invalidateKeys(invalidationKeys),
  };
}

/**
 * Client-side idempotency token. PR 2's offline outbox reuses the same key
 * when it replays a queued create, so the server never duplicates a note.
 */
export function createInboxIdempotencyKey(): string {
  return `inbox-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Create with an idempotency key; separated from the hook for unit testing. */
export async function submitInboxCreate(
  api: Pick<InboxApi, "create">,
  input: CreateInboxInput,
  idempotencyKey: string = createInboxIdempotencyKey(),
): Promise<InboxMutationResponse> {
  return unwrapApiResult(await api.create(input, idempotencyKey));
}

export function useCreateInboxItem() {
  return useMutation(
    inboxMutationOptions(
      async ({
        input,
        idempotencyKey,
      }: {
        input: CreateInboxInput;
        idempotencyKey?: string;
      }): Promise<InboxMutationResponse> =>
        submitInboxCreate(getApiClient().inbox, input, idempotencyKey),
    ),
  );
}

export function useUpdateInboxItem() {
  return useMutation(
    inboxMutationOptions(
      async ({ id, input }: { id: string; input: UpdateInboxInput }): Promise<InboxMutationResponse> =>
        unwrapApiResult(await getApiClient().inbox.update(id, input)),
    ),
  );
}

export function useArchiveInboxItem() {
  return useMutation(
    inboxMutationOptions(
      async (id: string): Promise<InboxMutationResponse> =>
        unwrapApiResult(await getApiClient().inbox.archive(id)),
    ),
  );
}

export function useRestoreInboxItem() {
  return useMutation(
    inboxMutationOptions(
      async (id: string): Promise<InboxMutationResponse> =>
        unwrapApiResult(await getApiClient().inbox.restore(id)),
    ),
  );
}

export function useConvertInboxItem() {
  return useMutation(
    inboxMutationOptions(
      async (id: string): Promise<InboxConversionResponse> =>
        unwrapApiResult(await getApiClient().inbox.convert(id)),
      INBOX_CONVERT_INVALIDATION_KEYS,
    ),
  );
}
