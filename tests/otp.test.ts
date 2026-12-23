import { expect, test } from 'bun:test';
import { randomDigits } from '../convex/utils/otp';

test('a sign-in code is eight digits, each about equally common', () => {
  const counts = new Array<number>(10).fill(0);
  for (let i = 0; i < 5000; i++) {
    const code = randomDigits(8);
    expect(code).toMatch(/^\d{8}$/);
    for (const digit of code) counts[Number(digit)]++;
  }
  // 40,000 digits, so 4,000 of each; seven standard deviations are about 420.
  for (const count of counts) expect(Math.abs(count - 4000)).toBeLessThan(420);
});
