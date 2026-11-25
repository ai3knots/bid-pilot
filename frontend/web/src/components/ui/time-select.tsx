import { HStack, Text } from "@chakra-ui/react";
import { AppNativeSelect } from "./native-select";

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

export interface TimeSelectProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  "aria-label"?: string;
}

export function TimeSelect({
  value,
  onChange,
  disabled,
  "aria-label": ariaLabel = "Time",
}: TimeSelectProps) {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  const hour = match ? match[1] : "09";
  const minute = match ? match[2] : "00";

  return (
    <HStack gap={1.5} w="fit-content">
      <AppNativeSelect
        w="76px"
        value={hour}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(`${e.target.value}:${minute}`)}
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </AppNativeSelect>
      <Text fontSize="sm" fontWeight="semibold" color="fg.muted">
        :
      </Text>
      <AppNativeSelect
        w="76px"
        value={minute}
        disabled={disabled}
        aria-label={`${ariaLabel} minute`}
        onChange={(e) => onChange(`${hour}:${e.target.value}`)}
      >
        {MINUTES.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </AppNativeSelect>
    </HStack>
  );
}
