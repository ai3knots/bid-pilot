import { Field as ChakraField } from "@chakra-ui/react";
import * as React from "react";

export interface FieldProps extends Omit<ChakraField.RootProps, "label"> {
  label?: React.ReactNode;
  helperText?: React.ReactNode;
  errorText?: React.ReactNode;
  optionalText?: React.ReactNode;
}

export const Field = React.forwardRef<HTMLDivElement, FieldProps>(
  function Field(props, ref) {
    const { label, children, helperText, errorText, optionalText, ...rest } = props;
    return (
      <ChakraField.Root ref={ref} gap={1.5} {...rest}>
        {label ? (
          <ChakraField.Label fontSize="sm" fontWeight="medium" color="fg">
            {label}
            <ChakraField.RequiredIndicator fallback={optionalText} />
          </ChakraField.Label>
        ) : null}
        {children}
        {helperText ? (
          <ChakraField.HelperText fontSize="xs" color="fg.muted">
            {helperText}
          </ChakraField.HelperText>
        ) : null}
        {errorText ? (
          <ChakraField.ErrorText fontSize="xs">{errorText}</ChakraField.ErrorText>
        ) : null}
      </ChakraField.Root>
    );
  },
);
