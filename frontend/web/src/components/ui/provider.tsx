"use client"

import { ChakraProvider } from "@chakra-ui/react"
import { system } from "@/theme"
import {
  ColorModeProvider,
  type ColorModeProviderProps,
} from "./color-mode"

export function Provider(props: ColorModeProviderProps) {
  return (
    <ChakraProvider value={system}>
      {/* Admin SPA is light-only: system dark was painting near-white fg onto white cards. */}
      <ColorModeProvider forcedTheme="light" enableSystem={false} defaultTheme="light" {...props} />
    </ChakraProvider>
  )
}
