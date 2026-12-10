import { sampleDemoPolicy } from '../demoPolicy';
import { translate } from '../i18n';

describe('sample demo ePolicy card', () => {
  it('formats with the shared money and short-reference helpers', () => {
    const card = sampleDemoPolicy();
    expect(card.demonstration).toBe(true);
    expect(card.premiumText).toBe('LAK 69,500');
    // Crockford base32 read-back: O becomes 0, printed as two groups of four.
    expect(card.shortRefText).toBe('DEM0-0000');
  });
});

describe('translate', () => {
  it('uses the web Lao dictionary and falls back to English', () => {
    expect(translate('Demonstration · no coverage', 'lo')).toBe('ສາທິດ · ບໍ່ມີການຄຸ້ມຄອງ');
    expect(translate('Demonstration · no coverage', 'en')).toBe('Demonstration · no coverage');
    expect(translate('Wallet', 'lo')).toBe('ກະເປົາ');
    expect(translate('A key nobody has translated', 'lo')).toBe('A key nobody has translated');
  });
});
