import type { ReactNode } from "react";

/** Yellow Bidman-style notice banner used on Project Filters pages. */
export function SettingsNotice({ children }: { children: ReactNode }) {
  return (
    <div className="bp-settings-notice" role="note">
      <strong>Notice!</strong> {children}
    </div>
  );
}
