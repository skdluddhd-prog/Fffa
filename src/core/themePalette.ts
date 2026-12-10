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
      bg: '#F3F6FB',
      bgGlow:
        'radial-gradient(circle at 12% 0%, #E1ECFD 0%, rgba(243,246,251,0) 56%), radial-gradient(circle at 88% 12%, #E8F0FC 0%, rgba(243,246,251,0) 48%)',
      surface: '#FFFFFF',
      surfaceMuted: '#EEF3FA',
      border: '#D7E1F0',
      accent: '#1D4ED8',
      accentHover: '#1E40AF',
      accentSoft: '#DBEAFE',
      themeColor: '#F3F6FB',
    },
    dark: {
      bg: '#090D16',
      bgGlow:
        'radial-gradient(circle at 15% 0%, #122346 0%, rgba(9,13,22,0) 56%), radial-gradient(circle at 88% 16%, #0E1B38 0%, rgba(9,13,22,0) 48%)',
      surface: '#111827',
      surfaceMuted: '#172135',
      border: '#24314A',
      accent: '#2563EB',
      accentHover: '#3B82F6',
      accentSoft: '#172554',
      themeColor: '#090D16',
    },
  },
  {
    id: 'emerald-pine',
    label: 'Emerald Mist',
    swatchHex: '#047857',
    light: {
      bg: '#F2F8F5',
      bgGlow:
        'radial-gradient(circle at 10% 0%, #D9F1E4 0%, rgba(242,248,245,0) 56%), radial-gradient(circle at 90% 18%, #E2F4EC 0%, rgba(242,248,245,0) 48%)',
      surface: '#FFFFFF',
      surfaceMuted: '#EBF4F0',
      border: '#CFE2D8',
      accent: '#047857',
      accentHover: '#065F46',
      accentSoft: '#D1FAE5',
      themeColor: '#F2F8F5',
    },
    dark: {
      bg: '#07120E',
      bgGlow:
        'radial-gradient(circle at 16% 0%, #0D2D23 0%, rgba(7,18,14,0) 56%), radial-gradient(circle at 88% 18%, #0A241C 0%, rgba(7,18,14,0) 48%)',
      surface: '#0E1C17',
      surfaceMuted: '#142720',
      border: '#203B31',
      accent: '#059669',
      accentHover: '#10B981',
      accentSoft: '#064E3B',
      themeColor: '#07120E',
    },
  },
  {
    id: 'warm-sandstone',
    label: 'Warm Sandstone',
    swatchHex: '#B45309',
    light: {
      bg: '#F8F4EE',
      bgGlow:
        'radial-gradient(circle at 12% 0%, #FDECD5 0%, rgba(248,244,238,0) 55%), radial-gradient(circle at 88% 14%, #F5E6D3 0%, rgba(248,244,238,0) 48%)',
      surface: '#FFFDF9',
      surfaceMuted: '#F2ECE2',
      border: '#E5DACB',
      accent: '#B45309',
      accentHover: '#92400E',
      accentSoft: '#FEF3C7',
      themeColor: '#F8F4EE',
    },
    dark: {
      bg: '#120E0A',
      bgGlow:
        'radial-gradient(circle at 16% 0%, #312011 0%, rgba(18,14,10,0) 55%), radial-gradient(circle at 90% 18%, #26180D 0%, rgba(18,14,10,0) 48%)',
      surface: '#1C1611',
      surfaceMuted: '#251E17',
      border: '#382C21',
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
      bg: '#F5F3FA',
      bgGlow:
        'radial-gradient(circle at 12% 0%, #E7DDFC 0%, rgba(245,243,250,0) 56%), radial-gradient(circle at 90% 15%, #ECE4FD 0%, rgba(245,243,250,0) 48%)',
      surface: '#FFFFFF',
      surfaceMuted: '#EEEAF7',
      border: '#DDD5EE',
      accent: '#6D28D9',
      accentHover: '#5B21B6',
      accentSoft: '#EDE9FE',
      themeColor: '#F5F3FA',
    },
    dark: {
      bg: '#0C0916',
      bgGlow:
        'radial-gradient(circle at 16% 0%, #241345 0%, rgba(12,9,22,0) 56%), radial-gradient(circle at 88% 18%, #1C1036 0%, rgba(12,9,22,0) 48%)',
      surface: '#151124',
      surfaceMuted: '#1D1732',
      border: '#2F254E',
      accent: '#7C3AED',
      accentHover: '#8B5CF6',
      accentSoft: '#2E1065',
      themeColor: '#0C0916',
    },
  },
  {
    id: 'crimson-graphite',
    label: 'Rose Graphite',
    swatchHex: '#BE123C',
    light: {
      bg: '#F8F3F5',
      bgGlow:
        'radial-gradient(circle at 12% 0%, #FCE1E9 0%, rgba(248,243,245,0) 56%), radial-gradient(circle at 88% 15%, #F6E4EB 0%, rgba(248,243,245,0) 48%)',
      surface: '#FFFFFF',
      surfaceMuted: '#F3EAEF',
      border: '#E6D4DC',
      accent: '#BE123C',
      accentHover: '#9F1239',
      accentSoft: '#FFE4E6',
      themeColor: '#F8F3F5',
    },
    dark: {
      bg: '#120A0E',
      bgGlow:
        'radial-gradient(circle at 16% 0%, #361221 0%, rgba(18,10,14,0) 56%), radial-gradient(circle at 88% 18%, #280E19 0%, rgba(18,10,14,0) 48%)',
      surface: '#1D1218',
      surfaceMuted: '#281921',
      border: '#3D2531',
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
