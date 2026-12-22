import { definePreset, palette } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';

/**
 * LendCraft PrimeNG preset — Aura base aligned to the Forest Teal & Fresh Mint palette.
 * Primary #0D3B3E · Secondary #2DD4BF · Surfaces #F4FAFA / #FFFFFF
 */
const primaryScale = palette('#0D3B3E') as Record<number, string>;
const secondaryScale = palette('#2DD4BF') as Record<number, string>;
const surfaceScale = palette('#F4FAFA') as Record<number, string>;

export const LendCraftPreset = definePreset(Aura, {
  primitive: {
    teal: primaryScale,
    emerald: secondaryScale,
    slate: surfaceScale,
  },
  semantic: {
    primary: {
      50: '{teal.50}',
      100: '{teal.100}',
      200: '{teal.200}',
      300: '{teal.300}',
      400: '{teal.400}',
      500: '{teal.500}',
      600: '{teal.600}',
      700: '{teal.700}',
      800: '{teal.800}',
      900: '{teal.900}',
      950: '{teal.950}',
    },
    colorScheme: {
      light: {
        primary: {
          color: '#0D3B3E',
          contrastColor: '#FFFFFF',
          hoverColor: '#092A2C',
          activeColor: '#061E20',
        },
        highlight: {
          background: 'rgba(13, 59, 62, 0.1)',
          focusBackground: 'rgba(13, 59, 62, 0.16)',
          color: '#0D3B3E',
          focusColor: '#0D3B3E',
        },
        surface: {
          0: '#FFFFFF',
          50: '#F4FAFA',
          100: '{slate.100}',
          200: '{slate.200}',
          300: '{slate.300}',
          400: '{slate.400}',
          500: '{slate.500}',
          600: '{slate.600}',
          700: '{slate.700}',
          800: '{slate.800}',
          900: '{slate.900}',
          950: '{slate.950}',
        },
        formField: {
          background: '#FFFFFF',
          disabledBackground: '#F4FAFA',
          filledBackground: '#F4FAFA',
          filledHoverBackground: '#E6F5F4',
          filledFocusBackground: '#FFFFFF',
          borderColor: '#D9ECEA',
          hoverBorderColor: '#B7DAD6',
          focusBorderColor: '#0D3B3E',
          invalidBorderColor: '#DC2626',
          color: '#0F2426',
          disabledColor: '#94A3B8',
          placeholderColor: '#94A3B8',
          invalidPlaceholderColor: '#DC2626',
          floatLabelColor: '#4B6769',
          floatLabelFocusColor: '#0D3B3E',
          floatLabelActiveColor: '#4B6769',
          floatLabelInvalidColor: '#DC2626',
          iconColor: '#4B6769',
          shadow: '0 0 0 0 rgba(0,0,0,0)',
        },
        text: {
          color: '#0F2426',
          hoverColor: '#0D3B3E',
          mutedColor: '#4B6769',
          hoverMutedColor: '#334E50',
        },
        content: {
          background: '#FFFFFF',
          hoverBackground: '#F4FAFA',
          borderColor: '#D9ECEA',
          color: '#0F2426',
          hoverColor: '#0F2426',
        },
        overlay: {
          select: {
            background: '#FFFFFF',
            borderColor: '#D9ECEA',
            color: '#0F2426',
          },
          popover: {
            background: '#FFFFFF',
            borderColor: '#D9ECEA',
            color: '#0F2426',
          },
          modal: {
            background: '#FFFFFF',
            borderColor: '#D9ECEA',
            color: '#0F2426',
          },
        },
      },
    },
  },
  components: {
    button: {
      root: {
        borderRadius: '0.5rem',
        roundedBorderRadius: '9999px',
        gap: '0.5rem',
        paddingX: '1.25rem',
        paddingY: '0.75rem',
        sm: {
          fontSize: '0.75rem',
          paddingX: '0.75rem',
          paddingY: '0.5rem',
        },
        lg: {
          fontSize: '1rem',
          paddingX: '2rem',
          paddingY: '0.875rem',
        },
      },
      colorScheme: {
        light: {
          root: {
            primary: {
              background: '#0D3B3E',
              hoverBackground: '#092A2C',
              activeBackground: '#061E20',
              borderColor: '#0D3B3E',
              hoverBorderColor: '#092A2C',
              activeBorderColor: '#061E20',
              color: '#FFFFFF',
              hoverColor: '#FFFFFF',
              activeColor: '#FFFFFF',
              focusRing: {
                color: 'rgba(13, 59, 62, 0.35)',
                shadow: '0 0 0 3px rgba(13, 59, 62, 0.35)',
              },
            },
            secondary: {
              background: '#2DD4BF',
              hoverBackground: '#14B8A6',
              activeBackground: '#0D9488',
              borderColor: '#2DD4BF',
              hoverBorderColor: '#14B8A6',
              activeBorderColor: '#0D9488',
              color: '#062426',
              hoverColor: '#062426',
              activeColor: '#FFFFFF',
            },
            success: {
              background: '#16A34A',
              hoverBackground: '#15803D',
              activeBackground: '#166534',
              borderColor: '#16A34A',
              hoverBorderColor: '#15803D',
              activeBorderColor: '#166534',
              color: '#FFFFFF',
            },
            danger: {
              background: '#DC2626',
              hoverBackground: '#B91C1C',
              activeBackground: '#991B1B',
              borderColor: '#DC2626',
              hoverBorderColor: '#B91C1C',
              activeBorderColor: '#991B1B',
              color: '#FFFFFF',
            },
          },
        },
      },
    },
    inputtext: {
      root: {
        borderRadius: '0.5rem',
        paddingX: '1rem',
        paddingY: '0.75rem',
      },
    },
    textarea: {
      root: {
        borderRadius: '0.5rem',
        paddingX: '1rem',
        paddingY: '0.75rem',
      },
    },
    select: {
      root: {
        borderRadius: '0.5rem',
        paddingX: '1rem',
        paddingY: '0.75rem',
      },
    },
    card: {
      root: {
        borderRadius: '0.75rem',
        shadow: '0 2px 8px rgba(13, 59, 62, 0.06), 0 1px 2px rgba(15, 36, 38, 0.04)',
      },
      body: {
        padding: '1.5rem',
        gap: '1rem',
      },
    },
    tag: {
      root: {
        fontSize: '0.75rem',
        fontWeight: '600',
        borderRadius: '9999px',
        padding: '0.25rem 0.5rem',
      },
    },
    chip: {
      root: {
        borderRadius: '9999px',
        paddingX: '0.75rem',
        paddingY: '0.375rem',
      },
    },
    dialog: {
      root: {
        borderRadius: '0.75rem',
        shadow: '0 12px 28px rgba(13, 59, 62, 0.14)',
      },
    },
    toast: {
      root: {
        borderRadius: '0.75rem',
      },
    },
  },
});

export default LendCraftPreset;
