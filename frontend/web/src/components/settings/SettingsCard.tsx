import { Button } from "@chakra-ui/react";
import type { ReactNode } from "react";

/** White settings card with primary title, body, and Submit footer — Bidman card.shadow pattern. */
export function SettingsCard({
  title,
  children,
  onSubmit,
  submitLabel = "Submit",
  submitting,
  footerLeft,
}: {
  title: string;
  children: ReactNode;
  onSubmit?: () => void;
  submitLabel?: string;
  submitting?: boolean;
  footerLeft?: ReactNode;
}) {
  return (
    <div className="bp-settings-card">
      <div className="bp-settings-card__head">
        <h2>{title}</h2>
      </div>
      <div className="bp-settings-card__body">{children}</div>
      {(onSubmit || footerLeft) && (
        <div className="bp-settings-card__foot">
          <div>{footerLeft}</div>
          {onSubmit && (
            <Button colorPalette="teal" onClick={onSubmit} loading={submitting}>
              {submitLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
