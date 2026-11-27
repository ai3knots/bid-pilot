import { HStack, Spinner } from "@chakra-ui/react";
import { LuCheck, LuCircleAlert } from "react-icons/lu";
import type { SaveStatus as Status } from "./useSaveQueue";

/** "Saving… / All changes saved / Last change not saved": the card-level answer to "did that stick?" for fields that save by themselves. */
export function SaveStatus({ status, testId }: { status: Status; testId: string }) {
  return (
    <HStack gap={1.5} fontSize="xs" color={status === "error" ? "fg.error" : "fg.muted"} aria-live="polite" data-testid={testId} minH={5}>
      {status === "saving" ? (
        <>
          <Spinner size="xs" /> Saving…
        </>
      ) : status === "saved" ? (
        <>
          <LuCheck size={14} /> All changes saved
        </>
      ) : status === "error" ? (
        <>
          <LuCircleAlert size={14} /> Last change not saved
        </>
      ) : null}
    </HStack>
  );
}
