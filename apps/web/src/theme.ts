import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';

const dark: MantineColorsTuple = [
  '#E6EBF1',
  '#C9D1DC',
  '#A0AAB8',
  '#8C96A5',
  '#2A323D',
  '#252D38',
  '#1E2733',
  '#151A21',
  '#121821',
  '#0D1117',
];

const brand: MantineColorsTuple = [
  '#E8F0FD',
  '#CFE0FB',
  '#9EC0F5',
  '#6B9FEF',
  '#4485E9',
  '#3A7BE0',
  '#2F6FD6',
  '#265DB6',
  '#1E4C95',
  '#153A74',
];

export const theme = createTheme({
  primaryColor: 'brand',
  primaryShade: { light: 6, dark: 6 },
  colors: { dark, brand },
  fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif',
  fontSizes: { xs: '12px', sm: '13px', md: '14px', lg: '16px', xl: '18px' },
  defaultRadius: 'md',
  radius: { xs: '4px', sm: '6px', md: '8px', lg: '10px', xl: '12px' },
  headings: { fontFamily: 'Inter, system-ui, sans-serif', fontWeight: '700' },
  cursorType: 'pointer',
});

export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    '--mantine-color-body': '#F5F7FA',
    '--mantine-color-dimmed': '#5B6676',
    '--mantine-color-anchor': '#1F58B8',
  },
  dark: {
    '--mantine-color-body': '#0D1117',
    '--mantine-color-text': '#E6EBF1',
    '--mantine-color-dimmed': '#A0AAB8',
    '--mantine-color-anchor': '#8AB8FF',
    '--mantine-color-default': '#151A21',
    '--mantine-color-default-border': '#2A323D',
    '--mantine-color-default-hover': '#1E2733',
  },
});
