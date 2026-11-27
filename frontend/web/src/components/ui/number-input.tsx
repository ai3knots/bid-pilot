import { Group, InputAddon, NumberInput as ChakraNumberInput } from "@chakra-ui/react";
import { useRef, useState } from "react";

export interface UnitNumberInputProps {
  value: number | null | undefined;
  onValueChange: (value: number | null) => void;
  /**
   * Called once when the person leaves the field (or presses Enter) after changing it, with the final value (null when cleared).
   * For fields that save by themselves instead of waiting for a Save button.
   */
  onCommit?: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  prefix?: string;
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
  w?: string | number;
  "aria-label"?: string;
  id?: string;
}

export function UnitNumberInput({
  value,
  onValueChange,
  onCommit,
  min,
  max,
  step = 1,
  prefix,
  unit,
  placeholder,
  disabled,
  size = "sm",
  w,
  "aria-label": ariaLabel,
  id,
}: UnitNumberInputProps) {
  const strValue =
    value === null || value === undefined || Number.isNaN(value) ? "" : String(value);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>("");
  /** The last value typed since the field was entered, kept so it can be reported once when the field is left. */
  const pending = useRef<{ value: number | null } | null>(null);

  const addonHeight = size === "xs" ? "8" : size === "sm" ? "9" : "10";

  const root = (
    <ChakraNumberInput.Root
      ids={id ? { input: id } : undefined}
      size={size}
      value={focused ? draft : strValue}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      allowMouseWheel={false}
      flex="1"
      minW="0"
      onFocusCapture={() => {
        if (!focused) {
          setFocused(true);
          setDraft(strValue);
        }
      }}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocused(false);
          if (pending.current) {
            const { value: finalValue } = pending.current;
            pending.current = null;
            onCommit?.(finalValue);
          }
        }
      }}
      onKeyDown={(e) => {
        if (onCommit && e.key === "Enter") (e.target as HTMLElement).blur();
      }}
      onValueChange={(details) => {
        setDraft(details.value);
        if (details.value.trim() === "") {
          pending.current = { value: null };
          onValueChange(null);
          return;
        }
        if (Number.isFinite(details.valueAsNumber)) {
          pending.current = { value: details.valueAsNumber };
          onValueChange(details.valueAsNumber);
        }
      }}
    >
      <ChakraNumberInput.Control>
        <ChakraNumberInput.IncrementTrigger />
        <ChakraNumberInput.DecrementTrigger />
      </ChakraNumberInput.Control>
      <ChakraNumberInput.Input
        aria-label={ariaLabel}
        placeholder={placeholder}
        className="tabular-nums"
        roundedLeft={prefix ? "0" : undefined}
        roundedRight={unit ? "0" : undefined}
      />
    </ChakraNumberInput.Root>
  );

  if (!prefix && !unit) {
    return (
      <Group w={w ?? "full"} minW="0">
        {root}
      </Group>
    );
  }

  return (
    <Group attached w={w ?? "full"} minW="0">
      {prefix ? (
        <InputAddon
          fontSize="xs"
          fontWeight="medium"
          color="fg.muted"
          bg="bg.subtle"
          borderColor="border"
          px={2.5}
          h={addonHeight}
        >
          {prefix}
        </InputAddon>
      ) : null}
      {root}
      {unit ? (
        <InputAddon
          fontSize="xs"
          fontWeight="medium"
          color="fg.muted"
          bg="bg.subtle"
          borderColor="border"
          px={2.5}
          h={addonHeight}
        >
          {unit}
        </InputAddon>
      ) : null}
    </Group>
  );
}
