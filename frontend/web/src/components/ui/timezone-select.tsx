import { useMemo } from "react";
import { AppNativeSelect } from "./native-select";

const FALLBACK_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function getTimezones(): string[] {
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    const values = intl.supportedValuesOf?.("timeZone");
    if (values && values.length > 0) {
      return values.includes("UTC") ? values : ["UTC", ...values];
    }
  } catch {
    // Fallback to curated list when Intl.supportedValuesOf is unavailable.
  }
  return FALLBACK_TIMEZONES;
}

export interface TimezoneSelectProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  "aria-label"?: string;
}

export function TimezoneSelect({
  value,
  onChange,
  disabled,
  "aria-label": ariaLabel = "Timezone",
}: TimezoneSelectProps) {
  const groups = useMemo(() => {
    const all = getTimezones();
    if (value && !all.includes(value)) {
      all.unshift(value);
    }
    const grouped = new Map<string, string[]>();
    for (const tz of all) {
      const region = tz.includes("/") ? tz.split("/")[0] : "Global";
      const list = grouped.get(region) ?? [];
      list.push(tz);
      grouped.set(region, list);
    }
    return [...grouped.entries()];
  }, [value]);

  return (
    <AppNativeSelect
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
    >
      {groups.map(([region, zones]) => (
        <optgroup key={region} label={region}>
          {zones.map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </optgroup>
      ))}
    </AppNativeSelect>
  );
}
