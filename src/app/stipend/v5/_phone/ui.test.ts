import { describe, expect, it } from "vitest";
import { money, press, spring } from "./ui";

describe("press", () => {
  const p = { down: 1, bottom: 1.2, release: 1.5 };
  it("rests, goes all the way down, holds, then pops past rest and settles", () => {
    expect(press(0.5, p)).toBe(0);
    expect(press(1.2, p)).toBeCloseTo(1, 6);
    expect(press(1.4, p)).toBeCloseTo(1, 6);
    const after = Array.from({ length: 60 }, (_, i) => press(1.5 + i * 0.02, p));
    expect(Math.min(...after)).toBeLessThan(-0.05); // pops up bigger than rest
    expect(press(3, p)).toBe(0);
  });
});

describe("spring", () => {
  it("starts at 0 and settles at exactly 1", () => {
    expect(spring(0)).toBe(0);
    expect(spring(0.7)).toBe(1);
  });
});

describe("money", () => {
  it("formats dollars with thousands and a real minus", () => {
    expect(money(1440)).toBe("$1,440.00");
    expect(money(7004.369)).toBe("$7,004.37");
    expect(money(-1440)).toBe("−$1,440.00");
  });
});
