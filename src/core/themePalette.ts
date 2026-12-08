export type WorkspacePaletteId =
  | 'arctic-cobalt'
  | 'emerald-pine'
  | 'warm-sandstone'
  | 'royal-plum'
  | 'crimson-graphite';

export interface WorkspacePalette {
  id: WorkspacePaletteId;
  label: string;
  swatchHex: string;
  light: {
    bg: string;
    bgGlow: string;
    surface: string;
    surfaceMuted: string;
    border: string;
    accent: string;
    accentHover: string;
    accentSoft: string;
    themeColor: string;
  };
  dark: {
    bg: string;
    bgGlow: string;
    surface: string;
    surfaceMuted: string;
    border: string;
    accent: string;
    accentHover: string;
    accentSoft: string;
    themeColor: string;
  };
}

export const WORKSPACE_PALETTES: WorkspacePalette[] = [
  {
    id: 'arctic-cobalt',
    label: 'Arctic Cobalt',
    swatchHex: '#1D4ED8',
    light: {
      bg: '#E8EFF8',
      bgGlow: 'radial-gradient(circle at 12% 0%, #D4E4FC 0%, rgba(232,239,248,0) 58%), radial-gradient(circle at 92% 14%, #DCE8FA 0%, rgba(232,239,248,0) 50%)',
      surface: '#FFFFFF',
      surfaceMuted: '#F1F5FB',
      border: '#D6E0EE',
      accent: '#1D4ED8',
      accentHover: '#1E40AF',
      accentSoft: '#DBEAFE',
      themeColor: '#E8EFF8',
    },
    dark: {
      bg: '#070B14',
      bgGlow: 'radial-gradient(circle at 15% 0%, #112247 0%, rgba(7,11,20,0) 55%), radial-gradient(circle at 88% 18%, #0E1B38 0%, rgba(7,11,20,0) 48%)',
      surface: '#0F1523',
      surfaceMuted: '#151D30',
      border: '#1F2A40',
      accent: '#2563EB',
      accentHover: '#3B82F6',
      accentSoft: '#172554',
      themeColor: '#070B14',
    },
  },
  {
    id: 'emerald-pine',
    label: 'Emerald Mist',
    swatchHex: '#047857',
    light: {
      bg: '#E7F2ED',
      bgGlow: 'radial-gradient(circle at 10% 0%, #CBEAD9 0%, rgba(231,242,237,0) 58%), radial-gradient(circle at 90% 18%, #D6EFE4 0%, rgba(231,242,237,0) 50%)',
      surface: '#FFFFFF',
      surfaceMuted: '#EFF7F3',
      border: '#CCE0D6',
      accent: '#047857',
      accentHover: '#065F46',
      accentSoft: '#D1FAE5',
      themeColor: '#E7F2ED',
    },
    dark: {
      bg: '#06110E',
      bgGlow: 'radial-gradient(circle at 16% 0%, #0D2D23 0%, rgba(6,17,14,0) 56%), radial-gradient(circle at 88% 18%, #0A241C 0%, rgba(6,17,14,0) 48%)',
      surface: '#0C1A16',
      surfaceMuted: '#11241E',
      border: '#1C352C',
      accent: '#059669',
      accentHover: '#10B981',
      accentSoft: '#064E3B',
      themeColor: '#06110E',
    },
  },
  {
    id: 'warm-sandstone',
    label: 'Warm Sandstone',
    swatchHex: '#B45309',
    light: {
      bg: '#F4EDE4',
      bgGlow: 'radial-gradient(circle at 12% 0%, #FDE6C9 0%, rgba(244,237,228,0) 55%), radial-gradient(circle at 88% 14%, #F2DEC8 0%, rgba(244,237,228,0) 50%)',
      surface: '#FFFDF9',
      surfaceMuted: '#F7F1E8',
      border: '#E5D8C7',
      accent: '#B45309',
      accentHover: '#92400E',
      accentSoft: '#FEF3C7',
      themeColor: '#F4EDE4',
    },
    dark: {
      bg: '#120E0A',
      bgGlow: 'radial-gradient(circle at 16% 0%, #312011 0%, rgba(18,14,10,0) 55%), radial-gradient(circle at 90% 18%, #26180D 0%, rgba(18,14,10,0) 48%)',
      surface: '#1A1510',
      surfaceMuted: '#241D16',
      border: '#362A20',
      accent: '#D97706',
      accentHover: '#F59E0B',
      accentSoft: '#451A03',
      themeColor: '#120E0A',
    },
  },
  {
    id: 'royal-plum',
    label: 'Midnight Violet',
    swatchHex: '#6D28D9',
    light: {
      bg: '#EFEBF8',
      bgGlow: 'radial-gradient(circle at 12% 0%, #E1D4FC 0%, rgba(239,235,248,0) 56%), radial-gradient(circle at 90% 15%, #E7DDFC 0%, rgba(239,235,248,0) 50%)',
      surface: '#FFFFFF',
      surfaceMuted: '#F4F1FA',
      border: '#DDD4EE',
      accent: '#6D28D9',
      accentHover: '#5B21B6',
      accentSoft: '#EDE9FE',
      themeColor: '#EFEBF8',
    },
    dark: {
      bg: '#0C0816',
      bgGlow: 'radial-gradient(circle at 16% 0%, #241345 0%, rgba(12,8,22,0) 56%), radial-gradient(circle at 88% 18%, #1C1036 0%, rgba(12,8,22,0) 48%)',
      surface: '#141022',
      surfaceMuted: '#1C1630',
      border: '#2C224A',
      accent: '#7C3AED',
      accentHover: '#8B5CF6',
      accentSoft: '#2E1065',
      themeColor: '#0C0816',
    },
  },
  {
    id: 'crimson-graphite',
    label: 'Rose Graphite',
    swatchHex: '#BE123C',
    light: {
      bg: '#F4ECF0',
      bgGlow: 'radial-gradient(circle at 12% 0%, #FAD5E0 0%, rgba(244,236,240,0) 56%), radial-gradient(circle at 88% 15%, #F2DCE4 0%, rgba(244,236,240,0) 50%)',
      surface: '#FFFFFF',
      surfaceMuted: '#F9F2F5',
      border: '#E8D5DD',
      accent: '#BE123C',
      accentHover: '#9F1239',
      accentSoft: '#FFE4E6',
      themeColor: '#F4ECF0',
    },
    dark: {
      bg: '#120A0E',
      bgGlow: 'radial-gradient(circle at 16% 0%, #361221 0%, rgba(18,10,14,0) 56%), radial-gradient(circle at 88% 18%, #280E19 0%, rgba(18,10,14,0) 48%)',
      surface: '#1B1116',
      surfaceMuted: '#25171E',
      border: '#3A232E',
      accent: '#E11D48',
      accentHover: '#F43F5E',
      accentSoft: '#4C0519',
      themeColor: '#120A0E',
    },
  },
];

export const PALETTE_STORAGE_KEY = 'kestrel_workspace_palette';

export function getPaletteById(id: string | null | undefined): WorkspacePalette {
  return WORKSPACE_PALETTES.find((p) => p.id === id) ?? WORKSPACE_PALETTES[0];
}
