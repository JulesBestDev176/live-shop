// Drawings used as product photos in the demo shop.

interface Drawing {
  body: string;
  dark: string;
  line: string;
  sole?: string;
  grip?: string;
}

const DRAWINGS = {
  dress: {
    body: 'M78 26 L90 22 Q100 36 110 22 L122 26 L134 62 L119 68 L118 88 Q142 138 150 180 Q100 193 50 180 Q58 138 82 88 L81 68 L66 62 Z',
    dark: 'M82 82 H118 V92 H82 Z',
    line: 'M92 98 Q84 140 76 184 M108 98 Q116 140 124 184 M100 98 V188',
  },
  tunic: {
    body: 'M70 32 L90 26 Q100 46 110 26 L130 32 L180 88 L158 122 L143 106 L148 178 Q100 187 52 178 L57 106 L42 122 L20 88 Z',
    dark: 'M88 27 Q100 48 112 27 L108 84 L100 94 L92 84 Z',
    line: 'M57 106 L62 74 M143 106 L138 74 M78 112 L74 180 M122 112 L126 180',
  },
  bag: {
    grip: 'M70 82 Q70 30 100 30 Q130 30 130 82',
    body: 'M42 82 H158 L168 166 Q168 176 158 176 H42 Q32 176 32 166 Z',
    dark: 'M42 82 H158 L152 120 Q100 138 48 120 Z',
    line: 'M94 126 H106 V138 H94 Z',
  },
  scarf: {
    body: 'M34 58 Q100 18 166 58 L158 96 Q100 62 42 96 Z M88 78 L58 178 L98 164 L102 84 Z M102 84 L110 170 L146 174 L116 80 Z',
    dark: 'M86 66 Q102 56 118 66 L118 92 Q102 100 86 92 Z',
    line: 'M46 78 Q100 40 154 78 M92 98 L78 168 M108 98 L126 170',
  },
  sandals: {
    sole: 'M54 28 Q86 20 88 70 Q90 110 84 152 Q80 180 62 178 Q44 176 44 148 Q46 118 40 88 Q30 36 54 28 Z M146 28 Q114 20 112 70 Q110 110 116 152 Q120 180 138 178 Q156 176 156 148 Q154 118 160 88 Q170 36 146 28 Z',
    body: 'M34 66 Q62 42 90 66 L90 100 Q62 76 41 102 Z M166 66 Q138 42 110 66 L110 100 Q138 76 159 102 Z',
    dark: 'M43 140 Q64 130 87 140 L86 152 Q64 142 44 152 Z M157 140 Q136 130 113 140 L114 152 Q136 142 156 152 Z',
    line: '',
  },
} satisfies Record<string, Drawing>;

export type DrawingName = keyof typeof DRAWINGS;

export function drawing(name: DrawingName, color: string): Buffer {
  const { body, dark, line, sole = '', grip = '' }: Drawing = DRAWINGS[name];
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="-20 -10 240 220">
    <rect x="-20" y="-10" width="240" height="220" fill="#EEF0F3"/>
    <path d="${sole}" fill="#D9B48A"/>
    <path d="${grip}" fill="none" stroke="${color}" stroke-width="7"/>
    <path d="${body}" fill="${color}"/>
    <path d="${dark}" fill="#000" fill-opacity=".2"/>
    <path d="${line}" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="2.5" stroke-linecap="round"/>
  </svg>`);
}
