import { maskPhone, normalizePhone } from './phone.js';

describe('Phone numbers', () => {
  it.each([
    ['77 123 45 67', '+221771234567'],
    ['+221 77-123-45-67', '+221771234567'],
    ['00221771234567', '+221771234567'],
    ['+33612345678', '+33612345678'],
    ['12345', null],
    ['+221 12 345 67 89', null],
  ])('reads %s', (input, expected) => expect(normalizePhone(input)).toBe(expected));

  it('masks the middle', () => expect(maskPhone('+221771234541')).toBe('77 *** ** 41'));
});
