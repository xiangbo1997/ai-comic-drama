import type { ComponentProps } from "react";
import { Loader2 } from "lucide-react";

export function WritingActionButton({
  pending,
  pendingLabel,
  children,
  disabled,
  ...props
}: ComponentProps<"button"> & { pending: boolean; pendingLabel: string }) {
  return (
    <button
      {...props}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
    >
      {pending ? (
        <>
          <Loader2
            aria-hidden="true"
            size={14}
            className="mr-1 inline motion-safe:animate-spin"
          />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}
