import { createSystem, defaultConfig, defineConfig } from "@chakra-ui/react";

/**
 * BidPilot admin SPA: forced light, high-contrast ops theme.
 * Ink on cool paper + teal actions — readable forms, cards, and chrome.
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
      lineHeight: "1.5",
    },
    "*, *::before, *::after": {
      borderColor: "border",
    },
  },
  theme: {
    tokens: {
      fonts: {
        heading: { value: '"IBM Plex Sans", "Segoe UI", ui-sans-serif, sans-serif' },
        body: { value: '"IBM Plex Sans", "Segoe UI", ui-sans-serif, sans-serif' },
        mono: { value: '"IBM Plex Mono", ui-monospace, monospace' },
      },
      colors: {
        brand: {
          50: { value: "#e6f7f5" },
          100: { value: "#c0ebe6" },
          200: { value: "#96ddd5" },
          300: { value: "#67cfc3" },
          400: { value: "#3fbdb0" },
          500: { value: "#0d9488" },
          600: { value: "#0f766e" },
          700: { value: "#115e59" },
          800: { value: "#134e4a" },
          900: { value: "#13403d" },
          950: { value: "#042f2e" },
        },
      },
    },
    semanticTokens: {
      colors: {
        bg: {
          canvas: {
            value: { _light: "#eef1f4", _dark: "#0b1220" },
          },
          DEFAULT: {
            value: { _light: "#ffffff", _dark: "#0b1220" },
          },
          subtle: {
            value: { _light: "#f5f7fa", _dark: "#111827" },
          },
          muted: {
            value: { _light: "#e8ecf1", _dark: "#1f2937" },
          },
          panel: {
            value: { _light: "#ffffff", _dark: "#111827" },
          },
        },
        fg: {
          DEFAULT: {
            value: { _light: "#101828", _dark: "#f8fafc" },
          },
          muted: {
            value: { _light: "#344054", _dark: "#94a3b8" },
          },
          subtle: {
            value: { _light: "#475467", _dark: "#64748b" },
          },
        },
        border: {
          DEFAULT: {
            value: { _light: "#667085", _dark: "#334155" },
          },
          muted: {
            value: { _light: "#98a2b3", _dark: "#1e293b" },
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
        // Darker teal solids so white labels clear WCAG AA on primary actions.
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
    recipes: {
      button: {
        base: {
          fontWeight: "600",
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
                bg: "bg.muted",
                borderColor: "fg.subtle",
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
              borderWidth: "2px",
              borderColor: "border",
              _placeholder: { color: "fg.subtle" },
              _hover: { borderColor: "fg" },
              _focusVisible: {
                borderColor: "brand.focusRing",
                outlineWidth: "2px",
                outlineColor: "brand.focusRing",
                outlineOffset: "1px",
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
              borderWidth: "2px",
              borderColor: "border",
              _placeholder: { color: "fg.subtle" },
              _hover: { borderColor: "fg" },
              _focusVisible: {
                borderColor: "brand.focusRing",
                outlineWidth: "2px",
                outlineColor: "brand.focusRing",
                outlineOffset: "1px",
              },
            },
          },
        },
      },
    },
  },
});

export const system = createSystem(defaultConfig, config);
