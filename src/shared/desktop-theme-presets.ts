import type { PaletteColor } from './settings'

// Community color palettes adapted to the eight Nola theme slots.
export const COMMUNITY_DESKTOP_THEMES = [
  {
    id: 'zen-inspired',
    label: 'Zen Inspired Theme',
    light: {
      white: '#F4EFE4', blue: '#2E2E2E', gray: '#5E5A52', red: '#DC2626',
      'chart-2': '#1E1E1E', 'chart-3': '#5E5A52', 'chart-4': '#A89F8F', 'chart-5': '#CFC8B8',
    },
    dark: {
      white: '#E8E3DA', blue: '#D1CFC0', gray: '#8E8A83', red: '#EF4444',
      'chart-2': '#D9CFC2', 'chart-3': '#8E8A83', 'chart-4': '#5C5A56', 'chart-5': '#3B3B3B',
    },
  },
  {
    id: 'claude-plus',
    label: 'Claude +',
    light: {
      white: '#F5F4EF', blue: '#C96442', gray: '#6E6D68', red: '#EF4444',
      'chart-2': '#9C87F5', 'chart-3': '#DED8C4', 'chart-4': '#DBD3F0', 'chart-5': '#B4552D',
    },
    dark: {
      white: '#F1F1EF', blue: '#D97757', gray: '#B7B5A9', red: '#EF4444',
      'chart-2': '#9C87F5', 'chart-3': '#1A1915', 'chart-4': '#2F2B48', 'chart-5': '#B4552D',
    },
  },
  {
    id: 'astrovista',
    label: 'AstroVista',
    light: {
      white: '#FFFFFF', blue: '#DF6035', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#E16F41', 'chart-3': '#D54450', 'chart-4': '#E2B146', 'chart-5': '#3C4C76',
    },
    dark: {
      white: '#E5E5E5', blue: '#DF6035', gray: '#808080', red: '#EF4444',
      'chart-2': '#E16F41', 'chart-3': '#D54450', 'chart-4': '#E2B146', 'chart-5': '#3C4C76',
    },
  },
  {
    id: 'minimal-neutral',
    label: 'Minimal Neutral',
    light: {
      white: '#FDFDFD', blue: '#171717', gray: '#737373', red: '#E7000B',
      'chart-2': '#3A81F6', 'chart-3': '#2563EF', 'chart-4': '#1A4EDA', 'chart-5': '#1F3FAD',
    },
    dark: {
      white: '#FAFAFA', blue: '#E5E5E5', gray: '#A1A1A1', red: '#FF6467',
      'chart-2': '#3A81F6', 'chart-3': '#2563EF', 'chart-4': '#1A4EDA', 'chart-5': '#1F3FAD',
    },
  },
  {
    id: 'sage-green',
    label: 'Sage Green',
    light: {
      white: '#FDFDFD', blue: '#AFBEA5', gray: '#878787', red: '#B3191F',
      'chart-2': '#7033FF', 'chart-3': '#FD822B', 'chart-4': '#3276E4', 'chart-5': '#747474',
    },
    dark: {
      white: '#F9F8F7', blue: '#AFBEA5', gray: '#928F8A', red: '#B3191F',
      'chart-2': '#59A626', 'chart-3': '#73BD42', 'chart-4': '#A9E382', 'chart-5': '#AFBEA5',
    },
  },
  {
    id: 'deep-purple',
    label: 'Deep Purple',
    light: {
      white: '#FFFFFF', blue: '#6B26D9', gray: '#6B7280', red: '#EF4343',
      'chart-2': '#0BB8DA', 'chart-3': '#29A366', 'chart-4': '#AF57DB', 'chart-5': '#EB4799',
    },
    dark: {
      white: '#F8FAFC', blue: '#945AF2', gray: '#B0ABBA', red: '#EF4343',
      'chart-2': '#30C9E8', 'chart-3': '#26D980', 'chart-4': '#C775F0', 'chart-5': '#F655A6',
    },
  },
] as const satisfies readonly {
  id: string
  label: string
  light: Record<PaletteColor, string>
  dark: Record<PaletteColor, string>
}[]
