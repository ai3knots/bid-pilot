import { createSystem, defaultConfig, defineConfig } from "@chakra-ui/react";

/**
 * BidPilot unified Chakra UI v3 design system.
 * +1pt readability typography scale, cool-slate surfaces, deep teal brand actions, crisp 1px borders.
 */
const config = defineConfig({
  strictTokens: false,
  globalCss: {
    html: {
      colorScheme: "light",
    },
    body: {
      bg: "bg.canvas",
      color: "fg",
      fontFamily: "body",
      fontSize: "md",
      lineHeight: "1.55",
    },
    "h1, h2, h3, h4": {
      textWrap: "balance",
      scrollMarginTop: "84px",
    },
    "button, [role='button'], a, select, input, textarea": {
      touchAction: "manipulation",
    },
  },
  theme: {
    tokens: {
      fonts: {
        heading: { value: '"IBM Plex Sans", "Segoe UI", ui-sans-serif, sans-serif' },
        body: { value: '"IBM Plex Sans", "Segoe UI", ui-sans-serif, sans-serif' },
        mono: { value: '"IBM Plex Mono", ui-monospace, monospace' },
      },
      fontSizes: {
        "2xs": { value: "0.75rem" },
        xs: { value: "0.8125rem" },
        sm: { value: "0.9375rem" },
        md: { value: "1rem" },
        lg: { value: "1.1875rem" },
        xl: { value: "1.3125rem" },
        "2xl": { value: "1.625rem" },
      },
      colors: {
        brand: {
          50: { value: "#f0fdfa" },
          100: { value: "#ccfbf1" },
          200: { value: "#99f6e4" },
          300: { value: "#5eead4" },
          400: { value: "#2dd4bf" },
          500: { value: "#14b8a6" },
          600: { value: "#0d9488" },
          700: { value: "#0f766e" },
          800: { value: "#115e59" },
          900: { value: "#134e4a" },
          950: { value: "#042f2e" },
        },
      },
    },
    semanticTokens: {
      colors: {
        bg: {
          canvas: {
            value: { _light: "#f1f5f9", _dark: "#0b1220" },
          },
          DEFAULT: {
            value: { _light: "#ffffff", _dark: "#0b1220" },
          },
          subtle: {
            value: { _light: "#f8fafc", _dark: "#111827" },
          },
          muted: {
            value: { _light: "#eef2f6", _dark: "#1f2937" },
          },
          panel: {
            value: { _light: "#ffffff", _dark: "#111827" },
          },
        },
        fg: {
          DEFAULT: {
            value: { _light: "#0f172a", _dark: "#f8fafc" },
          },
          muted: {
            value: { _light: "#475569", _dark: "#94a3b8" },
          },
          subtle: {
            value: { _light: "#64748b", _dark: "#64748b" },
          },
        },
        border: {
          DEFAULT: {
            value: { _light: "#cbd5e1", _dark: "#334155" },
          },
          muted: {
            value: { _light: "#e2e8f0", _dark: "#1e293b" },
          },
          emphasized: {
            value: { _light: "#94a3b8", _dark: "#475569" },
          },
        },
        brand: {
          solid: { value: "{colors.brand.700}" },
          contrast: { value: "#ffffff" },
          fg: { value: "{colors.brand.800}" },
          muted: { value: "{colors.brand.100}" },
          subtle: { value: "{colors.brand.50}" },
          emphasized: { value: "{colors.brand.200}" },
          focusRing: { value: "{colors.brand.600}" },
        },
        teal: {
          solid: { value: "{colors.brand.700}" },
          contrast: { value: "#ffffff" },
          fg: { value: "{colors.brand.800}" },
          muted: { value: "{colors.brand.100}" },
          subtle: { value: "{colors.brand.50}" },
          emphasized: { value: "{colors.brand.200}" },
          focusRing: { value: "{colors.brand.600}" },
        },
      },
    },
    slotRecipes: {
      switch: {
        slots: ["root", "label", "control", "thumb", "indicator"],
        variants: {
          variant: {
            solid: {
              control: {
                alignItems: "center",
                bg: "red.500",
                boxShadow: "inset 0 0 0 1px var(--chakra-colors-red-600)",
                _hover: {
                  bg: "red.600",
                },
                _checked: {
                  bg: "colorPalette.solid",
                  boxShadow: "none",
                  _hover: {
                    bg: "colorPalette.solid",
                  },
                },
              },
              thumb: {
                bg: "white",
                boxShadow: "sm",
                _checked: {
                  bg: "white",
                },
              },
            },
          },
        },
      },
      segmentGroup: {
        slots: ["root", "label", "item", "itemText", "itemControl", "indicator"],
        base: {
          root: {
            "--segment-indicator-bg": "{colors.brand.700}",
            bg: "bg.muted",
            borderWidth: "1px",
            borderColor: "border",
            p: "0.5",
          },
          indicator: {
            bg: "brand.solid",
            rounded: "sm",
            shadow: "xs",
          },
          item: {
            color: "fg.muted",
            fontWeight: "medium",
            _hover: {
              color: "fg",
            },
            _checked: {
              color: "white",
              fontWeight: "semibold",
              _hover: {
                color: "white",
              },
            },
          },
        },
      },
    },
    recipes: {
      button: {
        base: {
          fontWeight: "600",
          rounded: "md",
        },
        variants: {
          variant: {
            solid: {
              _disabled: {
                opacity: 0.55,
              },
            },
            outline: {
              borderWidth: "1px",
              borderColor: "border",
              color: "fg",
              bg: "bg.panel",
              _hover: {
                bg: "bg.subtle",
                borderColor: "border.emphasized",
              },
            },
            ghost: {
              color: "fg",
              _hover: { bg: "bg.muted" },
            },
          },
        },
      },
      input: {
        variants: {
          variant: {
            outline: {
              bg: "bg.panel",
              color: "fg",
              borderWidth: "1px",
              borderColor: "border",
              rounded: "md",
              _placeholder: { color: "fg.subtle" },
              _hover: { borderColor: "border.emphasized" },
              _focusVisible: {
                borderColor: "brand.focusRing",
                outlineWidth: "2px",
                outlineColor: "brand.focusRing",
                outlineOffset: "0px",
              },
            },
          },
        },
      },
      textarea: {
        variants: {
          variant: {
            outline: {
              bg: "bg.panel",
              color: "fg",
              borderWidth: "1px",
              borderColor: "border",
              rounded: "md",
              _placeholder: { color: "fg.subtle" },
              _hover: { borderColor: "border.emphasized" },
              _focusVisible: {
                borderColor: "brand.focusRing",
                outlineWidth: "2px",
                outlineColor: "brand.focusRing",
                outlineOffset: "0px",
              },
            },
          },
        },
      },
    },
  },
});

export const system = createSystem(defaultConfig, config);
