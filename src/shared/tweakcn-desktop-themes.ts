// Color tokens adapted from https://github.com/jnsahaj/tweakcn/blob/26028ebcc1229f1b8e6f3f41220538a9faedc541/utils/theme-presets.ts
// Mapped to Nola roles and converted to sRGB. Apache-2.0, see THIRD_PARTY_NOTICES.md.
import type { PalettePreferences } from './settings'

export const TWEAKCN_DESKTOP_THEMES = [
  {
    id: 'tweakcn-modern-minimal', label: 'Modern Minimal', category: 'minimal',
    light: {
      white: '#FFFFFF', blue: '#3B82F6', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#2563EB', 'chart-3': '#1D4ED8', 'chart-4': '#1E40AF', 'chart-5': '#1E3A8A',
      surface: '#FFFFFF', ink: '#333333', card: '#FFFFFF',
    },
    dark: {
      white: '#E5E5E5', blue: '#3B82F6', gray: '#A3A3A3', red: '#EF4444',
      'chart-2': '#3B82F6', 'chart-3': '#2563EB', 'chart-4': '#1D4ED8', 'chart-5': '#1E40AF',
      surface: '#171717', ink: '#E5E5E5', card: '#262626',
    },
  },
  {
    id: 'tweakcn-violet-bloom', label: 'Violet Bloom', category: 'expressive',
    light: {
      white: '#FDFDFD', blue: '#7033FF', gray: '#525252', red: '#E54B4F',
      'chart-2': '#7033FF', 'chart-3': '#FD822B', 'chart-4': '#3276E4', 'chart-5': '#747474',
      surface: '#FDFDFD', ink: '#000000', card: '#FDFDFD',
    },
    dark: {
      white: '#F0F0F0', blue: '#8C5CFF', gray: '#A0A0A0', red: '#F87171',
      'chart-2': '#8C5CFF', 'chart-3': '#FCA5A5', 'chart-4': '#5993F4', 'chart-5': '#A0A0A0',
      surface: '#1A1B1E', ink: '#F0F0F0', card: '#222327',
    },
  },
  {
    id: 'tweakcn-t3-chat', label: 'T3 Chat', category: 'product',
    light: {
      white: '#FAF5FA', blue: '#A84370', gray: '#834588', red: '#AB4347',
      'chart-2': '#6C12B9', 'chart-3': '#274754', 'chart-4': '#E8C468', 'chart-5': '#F4A462',
      surface: '#FAF5FA', ink: '#501854', card: '#FAF5FA',
    },
    dark: {
      white: '#D2C4DE', blue: '#A3004C', gray: '#C2B6CF', red: '#301015',
      'chart-2': '#934DCB', 'chart-3': '#E88C30', 'chart-4': '#AF57DB', 'chart-5': '#E23670',
      surface: '#221D27', ink: '#D2C4DE', card: '#2C2632',
    },
  },
  {
    id: 'tweakcn-twitter', label: 'Twitter', category: 'product',
    light: {
      white: '#F7F8F8', blue: '#1E9DF1', gray: '#0F1419', red: '#F4212E',
      'chart-2': '#00B87A', 'chart-3': '#F7B928', 'chart-4': '#17BF63', 'chart-5': '#E0245E',
      surface: '#FFFFFF', ink: '#0F1419', card: '#F7F8F8',
    },
    dark: {
      white: '#E7E9EA', blue: '#1C9CF0', gray: '#72767A', red: '#F4212E',
      'chart-2': '#00B87A', 'chart-3': '#F7B928', 'chart-4': '#17BF63', 'chart-5': '#E0245E',
      surface: '#000000', ink: '#E7E9EA', card: '#17181C',
    },
  },
  {
    id: 'tweakcn-mocha-mousse', label: 'Mocha Mousse', category: 'nature',
    light: {
      white: '#F1F0E5', blue: '#A37764', gray: '#8A655A', red: '#1F1A17',
      'chart-2': '#8A655A', 'chart-3': '#C39E88', 'chart-4': '#BAAB92', 'chart-5': '#A28777',
      surface: '#F1F0E5', ink: '#56453F', card: '#F1F0E5',
    },
    dark: {
      white: '#F1F0E5', blue: '#C39E88', gray: '#C5AA9B', red: '#E57373',
      'chart-2': '#BAAB92', 'chart-3': '#A37764', 'chart-4': '#8A655A', 'chart-5': '#A28777',
      surface: '#2D2521', ink: '#F1F0E5', card: '#3C332E',
    },
  },
  {
    id: 'tweakcn-bubblegum', label: 'Bubblegum', category: 'expressive',
    light: {
      white: '#FDEDC9', blue: '#D04F99', gray: '#7A7A7A', red: '#F96F70',
      'chart-2': '#84D2E2', 'chart-3': '#FBE2A7', 'chart-4': '#F3A0CA', 'chart-5': '#D7488E',
      surface: '#F6E6EE', ink: '#5B5B5B', card: '#FDEDC9',
    },
    dark: {
      white: '#F3E3EA', blue: '#FBE2A7', gray: '#E4A2B1', red: '#E35EA4',
      'chart-2': '#E4A2B1', 'chart-3': '#C67B96', 'chart-4': '#175C6C', 'chart-5': '#24272B',
      surface: '#12242E', ink: '#F3E3EA', card: '#1C2E38',
    },
  },
  {
    id: 'tweakcn-amethyst-haze', label: 'Amethyst Haze', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#8A79AB', gray: '#6B6880', red: '#D95C5C',
      'chart-2': '#E6A5B8', 'chart-3': '#77B8A1', 'chart-4': '#F0C88D', 'chart-5': '#A0BBE3',
      surface: '#F8F7FA', ink: '#3D3C4F', card: '#FFFFFF',
    },
    dark: {
      white: '#E0DDEF', blue: '#A995C9', gray: '#A09AAD', red: '#E57373',
      'chart-2': '#F2B8C6', 'chart-3': '#77B8A1', 'chart-4': '#F0C88D', 'chart-5': '#A0BBE3',
      surface: '#1A1823', ink: '#E0DDEF', card: '#232030',
    },
  },
  {
    id: 'tweakcn-notebook', label: 'Notebook', category: 'minimal',
    light: {
      white: '#FFFFFF', blue: '#606060', gray: '#505050', red: '#C87A7A',
      'chart-2': '#555555', 'chart-3': '#777777', 'chart-4': '#999999', 'chart-5': '#BBBBBB',
      surface: '#F9F9F9', ink: '#3A3A3A', card: '#FFFFFF',
    },
    dark: {
      white: '#DCDCDC', blue: '#B0B0B0', gray: '#A0A0A0', red: '#D9AFAF',
      'chart-2': '#D0D0D0', 'chart-3': '#B0B0B0', 'chart-4': '#909090', 'chart-5': '#707070',
      surface: '#2B2B2B', ink: '#DCDCDC', card: '#333333',
    },
  },
  {
    id: 'tweakcn-doom-64', label: 'Doom 64', category: 'retro',
    light: {
      white: '#B0B0B0', blue: '#B71C1C', gray: '#4A4A4A', red: '#FF6F00',
      'chart-2': '#556B2F', 'chart-3': '#4682B4', 'chart-4': '#FF6F00', 'chart-5': '#8D6E63',
      surface: '#CCCCCC', ink: '#1F1F1F', card: '#B0B0B0',
    },
    dark: {
      white: '#E0E0E0', blue: '#E53935', gray: '#A0A0A0', red: '#FFA000',
      'chart-2': '#689F38', 'chart-3': '#64B5F6', 'chart-4': '#FFA000', 'chart-5': '#A1887F',
      surface: '#1A1A1A', ink: '#E0E0E0', card: '#2A2A2A',
    },
  },
  {
    id: 'tweakcn-catppuccin', label: 'Catppuccin', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#8839EF', gray: '#6C6F85', red: '#D20F39',
      'chart-2': '#04A5E5', 'chart-3': '#40A02B', 'chart-4': '#FE640B', 'chart-5': '#DC8A78',
      surface: '#EFF1F5', ink: '#4C4F69', card: '#FFFFFF',
    },
    dark: {
      white: '#CDD6F4', blue: '#CBA6F7', gray: '#A6ADC8', red: '#F38BA8',
      'chart-2': '#89DCEB', 'chart-3': '#A6E3A1', 'chart-4': '#FAB387', 'chart-5': '#F5E0DC',
      surface: '#181825', ink: '#CDD6F4', card: '#1E1E2E',
    },
  },
  {
    id: 'tweakcn-graphite', label: 'Graphite', category: 'minimal',
    light: {
      white: '#F5F5F5', blue: '#606060', gray: '#666666', red: '#CC3333',
      'chart-2': '#476666', 'chart-3': '#909090', 'chart-4': '#A8A8A8', 'chart-5': '#C0C0C0',
      surface: '#F0F0F0', ink: '#333333', card: '#F5F5F5',
    },
    dark: {
      white: '#D9D9D9', blue: '#A0A0A0', gray: '#808080', red: '#E06666',
      'chart-2': '#7E9CA0', 'chart-3': '#707070', 'chart-4': '#585858', 'chart-5': '#404040',
      surface: '#1A1A1A', ink: '#D9D9D9', card: '#202020',
    },
  },
  {
    id: 'tweakcn-perpetuity', label: 'Perpetuity', category: 'expressive',
    light: {
      white: '#F2F7F7', blue: '#06858E', gray: '#427A7E', red: '#D13838',
      'chart-2': '#1E9EA6', 'chart-3': '#37B6BE', 'chart-4': '#5DC7CE', 'chart-5': '#8AD8DD',
      surface: '#E8F0F0', ink: '#0A4A55', card: '#F2F7F7',
    },
    dark: {
      white: '#4DE8E8', blue: '#4DE8E8', gray: '#36A5A5', red: '#E83C3C',
      'chart-2': '#36A5A5', 'chart-3': '#2D8A8A', 'chart-4': '#19595E', 'chart-5': '#0E383C',
      surface: '#0A1A20', ink: '#4DE8E8', card: '#0C2025',
    },
  },
  {
    id: 'tweakcn-kodama-grove', label: 'Kodama Grove', category: 'nature',
    light: {
      white: '#E7DBBF', blue: '#8D9D4F', gray: '#85766A', red: '#D98B7E',
      'chart-2': '#8A9F7B', 'chart-3': '#BAC9B4', 'chart-4': '#71856A', 'chart-5': '#5E6E58',
      surface: '#E4D7B0', ink: '#5C4B3E', card: '#E7DBBF',
    },
    dark: {
      white: '#EDE4D4', blue: '#8A9F7B', gray: '#A8A096', red: '#B5766A',
      'chart-2': '#9DB18C', 'chart-3': '#71856A', 'chart-4': '#A18F5C', 'chart-5': '#5E6E58',
      surface: '#3A3529', ink: '#EDE4D4', card: '#413C33',
    },
  },
  {
    id: 'tweakcn-cosmic-night', label: 'Cosmic Night', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#6E56CF', gray: '#6C6C8A', red: '#FF5470',
      'chart-2': '#9E8CFC', 'chart-3': '#5D5FEF', 'chart-4': '#7C75FA', 'chart-5': '#4740B3',
      surface: '#F5F5FF', ink: '#2A2A4A', card: '#FFFFFF',
    },
    dark: {
      white: '#E2E2F5', blue: '#A48FFF', gray: '#A0A0C0', red: '#FF5470',
      'chart-2': '#7986CB', 'chart-3': '#64B5F6', 'chart-4': '#4DB6AC', 'chart-5': '#FF79C6',
      surface: '#0F0F1A', ink: '#E2E2F5', card: '#1A1A2E',
    },
  },
  {
    id: 'tweakcn-tangerine', label: 'Tangerine', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#E05D38', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#EEA591', 'chart-3': '#5A7CA6', 'chart-4': '#466494', 'chart-5': '#334C82',
      surface: '#E8EBED', ink: '#333333', card: '#FFFFFF',
    },
    dark: {
      white: '#E5E5E5', blue: '#E05D38', gray: '#A3A3A3', red: '#EF4444',
      'chart-2': '#E6A08F', 'chart-3': '#5A7CA6', 'chart-4': '#466494', 'chart-5': '#334C82',
      surface: '#1C2433', ink: '#E5E5E5', card: '#2A3040',
    },
  },
  {
    id: 'tweakcn-quantum-rose', label: 'Quantum Rose', category: 'expressive',
    light: {
      white: '#FFF7FC', blue: '#E6067A', gray: '#C04283', red: '#D13869',
      'chart-2': '#C44B97', 'chart-3': '#9969B6', 'chart-4': '#7371BF', 'chart-5': '#5E84FF',
      surface: '#FFF0F8', ink: '#91185C', card: '#FFF7FC',
    },
    dark: {
      white: '#FFB3FF', blue: '#FF6BEF', gray: '#D67AD6', red: '#FF2876',
      'chart-2': '#C359E3', 'chart-3': '#9161FF', 'chart-4': '#6F73E2', 'chart-5': '#547AFF',
      surface: '#1A0922', ink: '#FFB3FF', card: '#2A1435',
    },
  },
  {
    id: 'tweakcn-nature', label: 'Nature', category: 'nature',
    light: {
      white: '#F8F5F0', blue: '#2E7D32', gray: '#6D4C41', red: '#C62828',
      'chart-2': '#388E3C', 'chart-3': '#2E7D32', 'chart-4': '#1B5E20', 'chart-5': '#0A1F0C',
      surface: '#F8F5F0', ink: '#3E2723', card: '#F8F5F0',
    },
    dark: {
      white: '#F0EBE5', blue: '#4CAF50', gray: '#D7CFC4', red: '#C62828',
      'chart-2': '#66BB6A', 'chart-3': '#4CAF50', 'chart-4': '#43A047', 'chart-5': '#388E3C',
      surface: '#1C2A1F', ink: '#F0EBE5', card: '#2D3A2E',
    },
  },
  {
    id: 'tweakcn-bold-tech', label: 'Bold Tech', category: 'retro',
    light: {
      white: '#FFFFFF', blue: '#8B5CF6', gray: '#7C3AED', red: '#EF4444',
      'chart-2': '#7C3AED', 'chart-3': '#6D28D9', 'chart-4': '#5B21B6', 'chart-5': '#4C1D95',
      surface: '#FFFFFF', ink: '#312E81', card: '#FFFFFF',
    },
    dark: {
      white: '#E0E7FF', blue: '#8B5CF6', gray: '#C4B5FD', red: '#EF4444',
      'chart-2': '#8B5CF6', 'chart-3': '#7C3AED', 'chart-4': '#6D28D9', 'chart-5': '#5B21B6',
      surface: '#0F172A', ink: '#E0E7FF', card: '#1E1B4B',
    },
  },
  {
    id: 'tweakcn-elegant-luxury', label: 'Elegant Luxury', category: 'minimal',
    light: {
      white: '#FAF7F5', blue: '#9B2C2C', gray: '#57534E', red: '#991B1B',
      'chart-2': '#9B2C2C', 'chart-3': '#7F1D1D', 'chart-4': '#B45309', 'chart-5': '#92400E',
      surface: '#FAF7F5', ink: '#1A1A1A', card: '#FAF7F5',
    },
    dark: {
      white: '#F5F5F4', blue: '#B91C1C', gray: '#D6D3D1', red: '#EF4444',
      'chart-2': '#EF4444', 'chart-3': '#DC2626', 'chart-4': '#FBBF24', 'chart-5': '#F59E0B',
      surface: '#1C1917', ink: '#F5F5F4', card: '#292524',
    },
  },
  {
    id: 'tweakcn-amber-minimal', label: 'Amber Minimal', category: 'minimal',
    light: {
      white: '#FFFFFF', blue: '#F59E0B', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#D97706', 'chart-3': '#B45309', 'chart-4': '#92400E', 'chart-5': '#78350F',
      surface: '#FFFFFF', ink: '#262626', card: '#FFFFFF',
    },
    dark: {
      white: '#E5E5E5', blue: '#F59E0B', gray: '#A3A3A3', red: '#EF4444',
      'chart-2': '#D97706', 'chart-3': '#92400E', 'chart-4': '#B45309', 'chart-5': '#92400E',
      surface: '#171717', ink: '#E5E5E5', card: '#262626',
    },
  },
  {
    id: 'tweakcn-supabase', label: 'Supabase', category: 'product',
    light: {
      white: '#FCFCFC', blue: '#72E3AD', gray: '#202020', red: '#CA3214',
      'chart-2': '#3B82F6', 'chart-3': '#8B5CF6', 'chart-4': '#F59E0B', 'chart-5': '#10B981',
      surface: '#FCFCFC', ink: '#171717', card: '#FCFCFC',
    },
    dark: {
      white: '#E2E8F0', blue: '#006239', gray: '#A2A2A2', red: '#541C15',
      'chart-2': '#60A5FA', 'chart-3': '#A78BFA', 'chart-4': '#FBBF24', 'chart-5': '#2DD4BF',
      surface: '#121212', ink: '#E2E8F0', card: '#171717',
    },
  },
  {
    id: 'tweakcn-neo-brutalism', label: 'Neo Brutalism', category: 'retro',
    light: {
      white: '#FFFFFF', blue: '#FF3333', gray: '#333333', red: '#000000',
      'chart-2': '#FFFF00', 'chart-3': '#0066FF', 'chart-4': '#00CC00', 'chart-5': '#CC00CC',
      surface: '#FFFFFF', ink: '#000000', card: '#FFFFFF',
    },
    dark: {
      white: '#FFFFFF', blue: '#FF6666', gray: '#CCCCCC', red: '#FFFFFF',
      'chart-2': '#FFFF33', 'chart-3': '#3399FF', 'chart-4': '#33CC33', 'chart-5': '#CC33CC',
      surface: '#000000', ink: '#FFFFFF', card: '#333333',
    },
  },
  {
    id: 'tweakcn-solar-dusk', label: 'Solar Dusk', category: 'nature',
    light: {
      white: '#F8F4EE', blue: '#B45309', gray: '#78716C', red: '#991B1B',
      'chart-2': '#78716C', 'chart-3': '#A16207', 'chart-4': '#78716C', 'chart-5': '#CA8A04',
      surface: '#FDFBF7', ink: '#4A3B33', card: '#F8F4EE',
    },
    dark: {
      white: '#F5F5F4', blue: '#F97316', gray: '#A8A29E', red: '#DC2626',
      'chart-2': '#0EA5E9', 'chart-3': '#EAB308', 'chart-4': '#A8A29E', 'chart-5': '#78716C',
      surface: '#1C1917', ink: '#F5F5F4', card: '#292524',
    },
  },
  {
    id: 'tweakcn-claymorphism', label: 'Claymorphism', category: 'expressive',
    light: {
      white: '#F5F5F4', blue: '#6366F1', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#4F46E5', 'chart-3': '#4338CA', 'chart-4': '#3730A3', 'chart-5': '#312E81',
      surface: '#E7E5E4', ink: '#1E293B', card: '#F5F5F4',
    },
    dark: {
      white: '#E2E8F0', blue: '#818CF8', gray: '#9CA3AF', red: '#EF4444',
      'chart-2': '#6366F1', 'chart-3': '#4F46E5', 'chart-4': '#4338CA', 'chart-5': '#3730A3',
      surface: '#1E1B18', ink: '#E2E8F0', card: '#2C2825',
    },
  },
  {
    id: 'tweakcn-cyberpunk', label: 'Cyberpunk', category: 'retro',
    light: {
      white: '#FFFFFF', blue: '#FF00C8', gray: '#0C0C1D', red: '#FF3D00',
      'chart-2': '#9000FF', 'chart-3': '#00E5FF', 'chart-4': '#00FFCC', 'chart-5': '#FFE600',
      surface: '#F8F9FA', ink: '#0C0C1D', card: '#FFFFFF',
    },
    dark: {
      white: '#ECEFF4', blue: '#FF00C8', gray: '#8085A6', red: '#FF3D00',
      'chart-2': '#9000FF', 'chart-3': '#00E5FF', 'chart-4': '#00FFCC', 'chart-5': '#FFE600',
      surface: '#0C0C1D', ink: '#ECEFF4', card: '#1E1E3F',
    },
  },
  {
    id: 'tweakcn-pastel-dreams', label: 'Pastel Dreams', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#A78BFA', gray: '#6B7280', red: '#FCA5A5',
      'chart-2': '#8B5CF6', 'chart-3': '#7C3AED', 'chart-4': '#6D28D9', 'chart-5': '#5B21B6',
      surface: '#F7F3F9', ink: '#374151', card: '#FFFFFF',
    },
    dark: {
      white: '#E0E7FF', blue: '#C0AAFD', gray: '#9CA3AF', red: '#FCA5A5',
      'chart-2': '#A78BFA', 'chart-3': '#8B5CF6', 'chart-4': '#7C3AED', 'chart-5': '#6D28D9',
      surface: '#1C1917', ink: '#E0E7FF', card: '#2D2535',
    },
  },
  {
    id: 'tweakcn-clean-slate', label: 'Clean Slate', category: 'minimal',
    light: {
      white: '#FFFFFF', blue: '#6366F1', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#4F46E5', 'chart-3': '#4338CA', 'chart-4': '#3730A3', 'chart-5': '#312E81',
      surface: '#F8FAFC', ink: '#1E293B', card: '#FFFFFF',
    },
    dark: {
      white: '#E2E8F0', blue: '#818CF8', gray: '#9CA3AF', red: '#EF4444',
      'chart-2': '#6366F1', 'chart-3': '#4F46E5', 'chart-4': '#4338CA', 'chart-5': '#3730A3',
      surface: '#0F172A', ink: '#E2E8F0', card: '#1E293B',
    },
  },
  {
    id: 'tweakcn-caffeine', label: 'Caffeine', category: 'nature',
    light: {
      white: '#FCFCFC', blue: '#644A40', gray: '#646464', red: '#E54D2E',
      'chart-2': '#FFDFB5', 'chart-3': '#E8E8E8', 'chart-4': '#FFE6C4', 'chart-5': '#66493E',
      surface: '#F9F9F9', ink: '#202020', card: '#FCFCFC',
    },
    dark: {
      white: '#EEEEEE', blue: '#FFE0C2', gray: '#B4B4B4', red: '#E54D2E',
      'chart-2': '#393028', 'chart-3': '#2A2A2A', 'chart-4': '#42382E', 'chart-5': '#FFE0C1',
      surface: '#111111', ink: '#EEEEEE', card: '#191919',
    },
  },
  {
    id: 'tweakcn-ocean-breeze', label: 'Ocean Breeze', category: 'nature',
    light: {
      white: '#FFFFFF', blue: '#22C55E', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#10B981', 'chart-3': '#059669', 'chart-4': '#047857', 'chart-5': '#065F46',
      surface: '#F0F8FF', ink: '#374151', card: '#FFFFFF',
    },
    dark: {
      white: '#D1D5DB', blue: '#34D399', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#2DD4BF', 'chart-3': '#22C55E', 'chart-4': '#10B981', 'chart-5': '#059669',
      surface: '#0F172A', ink: '#D1D5DB', card: '#1E293B',
    },
  },
  {
    id: 'tweakcn-retro-arcade', label: 'Retro Arcade', category: 'retro',
    light: {
      white: '#EEE8D5', blue: '#D33682', gray: '#073642', red: '#DC322F',
      'chart-2': '#2AA198', 'chart-3': '#D33682', 'chart-4': '#CB4B16', 'chart-5': '#DC322F',
      surface: '#FDF6E3', ink: '#073642', card: '#EEE8D5',
    },
    dark: {
      white: '#93A1A1', blue: '#D33682', gray: '#93A1A1', red: '#DC322F',
      'chart-2': '#2AA198', 'chart-3': '#D33682', 'chart-4': '#CB4B16', 'chart-5': '#DC322F',
      surface: '#002B36', ink: '#93A1A1', card: '#073642',
    },
  },
  {
    id: 'tweakcn-midnight-bloom', label: 'Midnight Bloom', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#6C5CE7', gray: '#6E6E6E', red: '#EF4444',
      'chart-2': '#8E44AD', 'chart-3': '#4B0082', 'chart-4': '#6495ED', 'chart-5': '#4682B4',
      surface: '#F9F9F9', ink: '#333333', card: '#FFFFFF',
    },
    dark: {
      white: '#E5E5E5', blue: '#6C5CE7', gray: '#A3A3A3', red: '#EF4444',
      'chart-2': '#8E44AD', 'chart-3': '#4B0082', 'chart-4': '#6495ED', 'chart-5': '#4682B4',
      surface: '#1A1D23', ink: '#E5E5E5', card: '#2F3436',
    },
  },
  {
    id: 'tweakcn-candyland', label: 'Candyland', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#FFC0CB', gray: '#6E6E6E', red: '#EF4444',
      'chart-2': '#87CEEB', 'chart-3': '#FFFF00', 'chart-4': '#FF99CC', 'chart-5': '#33CC33',
      surface: '#F7F9FA', ink: '#333333', card: '#FFFFFF',
    },
    dark: {
      white: '#E5E5E5', blue: '#FF99CC', gray: '#A3A3A3', red: '#EF4444',
      'chart-2': '#33CC33', 'chart-3': '#87CEEB', 'chart-4': '#FFFF00', 'chart-5': '#FFCC00',
      surface: '#1A1D23', ink: '#E5E5E5', card: '#2F3436',
    },
  },
  {
    id: 'tweakcn-northern-lights', label: 'Northern Lights', category: 'nature',
    light: {
      white: '#FFFFFF', blue: '#34A85A', gray: '#6E6E6E', red: '#EF4444',
      'chart-2': '#6495ED', 'chart-3': '#66D9EF', 'chart-4': '#4682B4', 'chart-5': '#1A9641',
      surface: '#F9F9FA', ink: '#333333', card: '#FFFFFF',
    },
    dark: {
      white: '#E5E5E5', blue: '#34A85A', gray: '#A3A3A3', red: '#EF4444',
      'chart-2': '#4682B4', 'chart-3': '#6495ED', 'chart-4': '#66D9EF', 'chart-5': '#1A9641',
      surface: '#1A1D23', ink: '#E5E5E5', card: '#2F3436',
    },
  },
  {
    id: 'tweakcn-vintage-paper', label: 'Vintage Paper', category: 'retro',
    light: {
      white: '#FFFCF5', blue: '#A67C52', gray: '#7D6B56', red: '#B54A35',
      'chart-2': '#8D6E4C', 'chart-3': '#735A3A', 'chart-4': '#B3906F', 'chart-5': '#C0A080',
      surface: '#F5F1E6', ink: '#4A3F35', card: '#FFFCF5',
    },
    dark: {
      white: '#ECE5D8', blue: '#C0A080', gray: '#C5BCAC', red: '#B54A35',
      'chart-2': '#B3906F', 'chart-3': '#A67C52', 'chart-4': '#8D6E4C', 'chart-5': '#735A3A',
      surface: '#2D2621', ink: '#ECE5D8', card: '#3A322C',
    },
  },
  {
    id: 'tweakcn-sunset-horizon', label: 'Sunset Horizon', category: 'nature',
    light: {
      white: '#FFFFFF', blue: '#FF7E5F', gray: '#78716C', red: '#E63946',
      'chart-2': '#FEB47B', 'chart-3': '#FFCAA7', 'chart-4': '#FFAD8F', 'chart-5': '#CE6A57',
      surface: '#FFF9F5', ink: '#3D3436', card: '#FFFFFF',
    },
    dark: {
      white: '#F2E9E4', blue: '#FF7E5F', gray: '#D7C6BC', red: '#E63946',
      'chart-2': '#FEB47B', 'chart-3': '#FFCAA7', 'chart-4': '#FFAD8F', 'chart-5': '#CE6A57',
      surface: '#2A2024', ink: '#F2E9E4', card: '#392F35',
    },
  },
  {
    id: 'tweakcn-starry-night', label: 'Starry Night', category: 'expressive',
    light: {
      white: '#E3EAF2', blue: '#3A5BA0', gray: '#3A5BA0', red: '#2D1E2F',
      'chart-2': '#F7C873', 'chart-3': '#6EA3C1', 'chart-4': '#B0B8C1', 'chart-5': '#2D1E2F',
      surface: '#F5F7FA', ink: '#1A2238', card: '#E3EAF2',
    },
    dark: {
      white: '#E6EAF3', blue: '#3A5BA0', gray: '#7A88A1', red: '#A04A6C',
      'chart-2': '#FFE066', 'chart-3': '#6EA3C1', 'chart-4': '#7A88A1', 'chart-5': '#A04A6C',
      surface: '#181A24', ink: '#E6EAF3', card: '#23243A',
    },
  },
  {
    id: 'tweakcn-claude', label: 'Claude', category: 'product',
    light: {
      white: '#FAF9F5', blue: '#C96442', gray: '#83827D', red: '#141413',
      'chart-2': '#9C87F5', 'chart-3': '#DED8C4', 'chart-4': '#DBD3F0', 'chart-5': '#B4552D',
      surface: '#FAF9F5', ink: '#3D3929', card: '#FAF9F5',
    },
    dark: {
      white: '#C3C0B6', blue: '#D97757', gray: '#B7B5A9', red: '#EF4444',
      'chart-2': '#9C87F5', 'chart-3': '#1A1915', 'chart-4': '#2F2B48', 'chart-5': '#B4552D',
      surface: '#262624', ink: '#C3C0B6', card: '#262624',
    },
  },
  {
    id: 'tweakcn-vercel', label: 'Vercel', category: 'product',
    light: {
      white: '#FFFFFF', blue: '#000000', gray: '#525252', red: '#E54B4F',
      'chart-2': '#2D62EF', 'chart-3': '#A4A4A4', 'chart-4': '#E4E4E4', 'chart-5': '#747474',
      surface: '#FCFCFC', ink: '#000000', card: '#FFFFFF',
    },
    dark: {
      white: '#FFFFFF', blue: '#FFFFFF', gray: '#A4A4A4', red: '#FF5B5B',
      'chart-2': '#2671F4', 'chart-3': '#747474', 'chart-4': '#525252', 'chart-5': '#E4E4E4',
      surface: '#000000', ink: '#FFFFFF', card: '#090909',
    },
  },
  {
    id: 'tweakcn-darkmatter', label: 'Darkmatter', category: 'retro',
    light: {
      white: '#FFFFFF', blue: '#D87943', gray: '#6B7280', red: '#EF4444',
      'chart-2': '#E78A53', 'chart-3': '#FBCB97', 'chart-4': '#888888', 'chart-5': '#999999',
      surface: '#FFFFFF', ink: '#111827', card: '#FFFFFF',
    },
    dark: {
      white: '#C1C1C1', blue: '#E78A53', gray: '#888888', red: '#5F8787',
      'chart-2': '#E78A53', 'chart-3': '#FBCB97', 'chart-4': '#888888', 'chart-5': '#999999',
      surface: '#121113', ink: '#C1C1C1', card: '#121212',
    },
  },
  {
    id: 'tweakcn-mono', label: 'Mono', category: 'minimal',
    light: {
      white: '#FFFFFF', blue: '#737373', gray: '#717171', red: '#E7000B',
      'chart-2': '#737373', 'chart-3': '#737373', 'chart-4': '#737373', 'chart-5': '#737373',
      surface: '#FFFFFF', ink: '#0A0A0A', card: '#FFFFFF',
    },
    dark: {
      white: '#FAFAFA', blue: '#737373', gray: '#A1A1A1', red: '#FF6467',
      'chart-2': '#737373', 'chart-3': '#737373', 'chart-4': '#737373', 'chart-5': '#737373',
      surface: '#0A0A0A', ink: '#FAFAFA', card: '#191919',
    },
  },
  {
    id: 'tweakcn-soft-pop', label: 'Soft Pop', category: 'expressive',
    light: {
      white: '#FFFFFF', blue: '#4F46E5', gray: '#333333', red: '#EF4444',
      'chart-2': '#14B8A6', 'chart-3': '#F59E0B', 'chart-4': '#EC4899', 'chart-5': '#22C55E',
      surface: '#F7F9F3', ink: '#000000', card: '#FFFFFF',
    },
    dark: {
      white: '#FFFFFF', blue: '#818CF8', gray: '#CCCCCC', red: '#F87171',
      'chart-2': '#2DD4BF', 'chart-3': '#FCD34D', 'chart-4': '#F472B6', 'chart-5': '#4ADE80',
      surface: '#000000', ink: '#FFFFFF', card: '#1A212B',
    },
  },
  {
    id: 'tweakcn-sage-garden', label: 'Sage Garden', category: 'nature',
    light: {
      white: '#FFFFFF', blue: '#7C9082', gray: '#6B7280', red: '#C73E3A',
      'chart-2': '#A0AA88', 'chart-3': '#8B9D83', 'chart-4': '#6B7280', 'chart-5': '#E8E6E1',
      surface: '#F8F7F4', ink: '#1A1F2E', card: '#FFFFFF',
    },
    dark: {
      white: '#F5F5F5', blue: '#7C9082', gray: '#A0A0A0', red: '#EF4444',
      'chart-2': '#A0AA88', 'chart-3': '#8B9D83', 'chart-4': '#6B7280', 'chart-5': '#5A6B5E',
      surface: '#0A0A0A', ink: '#F5F5F5', card: '#121212',
    },
  },
] as const satisfies readonly {
  id: string
  label: string
  category: 'minimal' | 'nature' | 'expressive' | 'retro' | 'product'
  light: PalettePreferences
  dark: PalettePreferences
}[]
