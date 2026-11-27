import { Switch as ChakraSwitch } from "@chakra-ui/react";
import type { ReactNode } from "react";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  colorPalette?: string;
  children?: ReactNode;
  "aria-label"?: string;
  id?: string;
}

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  size = "md",
  colorPalette = "brand",
  children,
  "aria-label": ariaLabel,
  id,
}: SwitchProps) {
  return (
    <ChakraSwitch.Root
      ids={id ? { hiddenInput: id } : undefined}
      size={size}
      colorPalette={colorPalette}
      checked={checked}
      disabled={disabled}
      cursor={disabled ? "not-allowed" : "pointer"}
      onCheckedChange={(details) => onCheckedChange(details.checked)}
    >
      <ChakraSwitch.HiddenInput aria-label={ariaLabel} />
      <ChakraSwitch.Control>
        <ChakraSwitch.Thumb />
      </ChakraSwitch.Control>
      {children ? <ChakraSwitch.Label cursor={disabled ? "not-allowed" : "pointer"}>{children}</ChakraSwitch.Label> : null}
    </ChakraSwitch.Root>
  );
}
