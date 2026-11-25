import { NativeSelect, type NativeSelectRootProps } from "@chakra-ui/react";
import type { ChangeEventHandler, ReactNode } from "react";

export interface AppNativeSelectProps {
  value: string | number;
  onChange: ChangeEventHandler<HTMLSelectElement>;
  children: ReactNode;
  size?: "xs" | "sm" | "md";
  disabled?: boolean;
  w?: NativeSelectRootProps["w"];
  maxW?: NativeSelectRootProps["maxW"];
  "aria-label"?: string;
  id?: string;
}

export function AppNativeSelect({
  value,
  onChange,
  children,
  size = "sm",
  disabled,
  w,
  maxW,
  "aria-label": ariaLabel,
  id,
}: AppNativeSelectProps) {
  return (
    <NativeSelect.Root size={size} disabled={disabled} w={w} maxW={maxW}>
      <NativeSelect.Field
        id={id}
        value={value}
        onChange={onChange}
        aria-label={ariaLabel}
        bg="bg.panel"
      >
        {children}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  );
}
