import { Group, InputAddon, NumberInput as ChakraNumberInput } from "@chakra-ui/react";

export interface UnitNumberInputProps {
  value: number | null | undefined;
  onValueChange: (value: number | null) => void;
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

  const root = (
    <ChakraNumberInput.Root
      id={id}
      size={size}
      value={strValue}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      allowMouseWheel={false}
      flex="1"
      minW="0"
      onValueChange={(details) => {
        if (details.value.trim() === "") {
          onValueChange(null);
          return;
        }
        if (Number.isFinite(details.valueAsNumber)) {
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
          h={size === "xs" ? "7" : size === "sm" ? "8" : "9"}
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
          h={size === "xs" ? "7" : size === "sm" ? "8" : "9"}
        >
          {unit}
        </InputAddon>
      ) : null}
    </Group>
  );
}
