import { definePreset, palette } from '@primeuix/themes';
import Aura from '@primeuix/themes/aura';

/**
 * LendCraft Admin Web PrimeNG preset — Forest Teal & Fresh Mint control room palette.
 * Primary #0D9488 (teal) · Sidebar #082F32 (deep forest teal) · Accents #2DD4BF (mint).
 */
const primaryScale = palette('#0D9488') as Record<number, string>;
const surfaceScale = palette('#F4FAFA') as Record<number, string>;

export const AdminPreset = definePreset(Aura, {
  primitive: {
    teal: primaryScale,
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
          color: '#0D9488',
          contrastColor: '#FFFFFF',
          hoverColor: '#0F766E',
          activeColor: '#115E59',
        },
        highlight: {
          background: 'rgba(13, 148, 136, 0.1)',
          focusBackground: 'rgba(13, 148, 136, 0.16)',
          color: '#0D9488',
          focusColor: '#0D9488',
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
          focusBorderColor: '#0D9488',
          invalidBorderColor: '#DC2626',
          color: '#0F2426',
          disabledColor: '#94A3B8',
          placeholderColor: '#94A3B8',
          invalidPlaceholderColor: '#DC2626',
          floatLabelColor: '#4B6769',
          floatLabelFocusColor: '#0D9488',
          floatLabelActiveColor: '#4B6769',
          floatLabelInvalidColor: '#DC2626',
          iconColor: '#4B6769',
          shadow: '0 0 0 0 rgba(0,0,0,0)',
        },
        content: {
          background: '#FFFFFF',
          hoverBackground: '#F4FAFA',
          borderColor: '#D9ECEA',
          color: '#0F2426',
          hoverColor: '#0F2426',
        },
        text: {
          color: '#0F2426',
          hoverColor: '#0F2426',
          mutedColor: '#4B6769',
          hoverMutedColor: '#334E50',
        },
      },
    },
  },
  components: {
    button: {
      root: {
        borderRadius: '999px',
        paddingX: '1.05rem',
        paddingY: '0.55rem',
        gap: '0.4rem',
        sm: {
          fontSize: '0.8125rem',
          paddingX: '0.85rem',
          paddingY: '0.4rem',
        },
      },
    },
    toggleswitch: {
      root: {
        width: '2.75rem',
        height: '1.5rem',
        borderRadius: '999px',
        gap: '0.1875rem',
        borderWidth: '0',
      },
      handle: {
        size: '1.125rem',
        borderRadius: '999px',
      },
    },
    dialog: {
      root: {
        borderRadius: '16px',
        shadow: '0 22px 50px -16px rgb(13 59 62 / 0.28)',
      },
      header: {
        padding: '1.15rem 1.25rem 0.85rem',
      },
      title: {
        fontWeight: '700',
        fontSize: '1.05rem',
      },
      content: {
        padding: '0.85rem 1.25rem 1rem',
      },
      footer: {
        padding: '0.9rem 1.25rem 1.15rem',
        gap: '0.5rem',
      },
    },
    confirmdialog: {
      icon: {
        size: '1.75rem',
      },
    },
  },
});
