import { brandColor, duration, choiceText, fcfa, initials, luminance, phoneText } from './format';

describe('format', () => {
  it('groups thousands', () => {
    expect(fcfa(500)).toBe('500\u00a0F');
    expect(fcfa(1250000)).toBe('1\u00a0250\u00a0000\u00a0F');
  });

  it('keeps white text readable on any shop colour', () => {
    const contrast = (hex: string) => 1.05 / (luminance(hex) + 0.05);
    expect(brandColor('#C8104B')).toBe('#C8104B');
    expect(brandColor('#F26A1B')).toBe('#F26A1B');
    for (const light of ['#FFC21A', '#FFFFFF', '#00FF00']) {
      expect(contrast(brandColor(light))).toBeGreaterThanOrEqual(3);
    }
  });

  it('describes a choice', () => {
    expect(choiceText({ colorName: 'Rouge', size: 'M', quantity: 2 })).toBe('Rouge, taille M × 2');
    expect(choiceText({ colorName: 'Noir', size: '', quantity: 1, preorder: true })).toBe(
      'Noir × 1, sur commande',
    );
  });

  it('shortens names and phones', () => {
    expect(initials('Awa Couture')).toBe('AC');
    expect(phoneText('+221771234567')).toBe('77\u00a0123\u00a045\u00a067');
  });
});

describe('duration', () => {
  it('stays readable however long the seller chose to wait', () => {
    expect(duration(545)).toBe('9:05');
    expect(duration(3 * 3600)).toBe('3 h 00');
    expect(duration(10 * 86_400)).toBe('10 jours');
  });
});
