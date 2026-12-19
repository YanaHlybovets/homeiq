import { describe, expect, it } from "vitest";
import { formatAmount, formatMilli, formatPriceE4, formatQuantity, formatUah, parseAmountKop, parseDecimal, parseMilli, parsePriceE4, todayInKyiv, toInput } from "../src/shared/money.ts";

const NBSP = " ";

describe("parsing what people type", () => {
  it("accepts both , and . as the decimal separator", () => {
    expect(parseAmountKop("165,00")).toBe(16500);
    expect(parseAmountKop("165.00")).toBe(16500);
    expect(parseAmountKop("165,5")).toBe(16550);
    expect(parseAmountKop("165")).toBe(16500);
    expect(parseMilli("126,000")).toBe(126000);
    expect(parseMilli("120.5")).toBe(120500);
    expect(parsePriceE4("30,17")).toBe(301700);
    expect(parsePriceE4("4.32")).toBe(43200);
  });

  it("accepts spaces as thousands separators and around the number", () => {
    expect(parseAmountKop(" 1 234,56 ")).toBe(123456);
    expect(parseAmountKop(`1${NBSP}234,56`)).toBe(123456);
    expect(parseAmountKop("1 234,56")).toBe(123456);
  });

  it("accepts a leading or trailing separator", () => {
    expect(parseMilli(",5")).toBe(500);
    expect(parseMilli("12.")).toBe(12000);
  });

  it("refuses more decimals than the field holds, instead of rounding", () => {
    expect(parseAmountKop("1,005")).toBeNull();
    expect(parseMilli("1,0005")).toBeNull();
    expect(parsePriceE4("4,32001")).toBeNull();
  });

  it("refuses text, empty input, two separators, and thousands commas", () => {
    for (const bad of ["", " ", "abc", "1,2,3", "1.234,56", "12a", "--1", "1 234.5.6", ".", ","]) {
      expect(parseAmountKop(bad), bad).toBeNull();
    }
  });

  it("allows a negative amount (a credit), but never a negative meter value or tariff", () => {
    expect(parseAmountKop("-12,50")).toBe(-1250);
    expect(parseAmountKop("-0")).toBe(0);
    expect(parseMilli("-1")).toBeNull();
    expect(parsePriceE4("-1")).toBeNull();
  });

  it("handles leading zeros and refuses numbers too big to be exact", () => {
    expect(parseDecimal("007,5", 2)).toBe(750);
    expect(parseDecimal("99999999999999999", 2)).toBeNull();
  });
});

describe("formatting", () => {
  it("money in Ukrainian: 1 234,56 грн, with non-breaking spaces", () => {
    expect(formatUah(123456, "uk")).toBe(`1${NBSP}234,56${NBSP}грн`);
    expect(formatUah(16500, "uk")).toBe(`165,00${NBSP}грн`);
    expect(formatUah(5, "uk")).toBe(`0,05${NBSP}грн`);
    expect(formatUah(0, "uk")).toBe(`0,00${NBSP}грн`);
    expect(formatUah(123456789, "uk")).toBe(`1${NBSP}234${NBSP}567,89${NBSP}грн`);
  });

  it("money in English: UAH 1,234.56", () => {
    expect(formatUah(123456, "en")).toBe(`UAH${NBSP}1,234.56`);
    expect(formatUah(77760, "en")).toBe(`UAH${NBSP}777.60`);
  });

  it("negative money uses a real minus sign", () => {
    expect(formatUah(-1250, "uk")).toBe(`−12,50${NBSP}грн`);
  });

  it("meter values always show 3 decimals", () => {
    expect(formatMilli(5500, "uk")).toBe("5,500");
    expect(formatMilli(126000, "en")).toBe("126.000");
    expect(formatQuantity(258000, "uk")).toBe("258");
    expect(formatQuantity(5970, "uk")).toBe("5,97");
    expect(formatQuantity(1234567, "en")).toBe("1,234.567");
    expect(formatMilli(1234567, "uk")).toBe(`1${NBSP}234,567`);
    expect(formatMilli(1, "uk")).toBe("0,001");
  });

  it("tariffs show 2 to 4 decimals, never hiding a digit", () => {
    expect(formatPriceE4(300000, "uk")).toBe("30,00");
    expect(formatPriceE4(301700, "uk")).toBe("30,17");
    expect(formatPriceE4(301750, "uk")).toBe("30,175");
    expect(formatPriceE4(43201, "en")).toBe("4.3201");
  });

  it("parse → format → parse gives the same number", () => {
    for (const kop of [0, 1, 99, 100, 16500, 123456, 987654321]) {
      expect(parseAmountKop(formatUah(kop, "uk").replace(`${NBSP}грн`, ""))).toBe(kop);
    }
  });
});

describe("values for input fields", () => {
  it("has no thousands separators, so it parses back exactly in both languages", () => {
    expect(toInput(1234567, 3, "uk")).toBe("1234,567");
    expect(toInput(1234567, 3, "en")).toBe("1234.567");
    expect(toInput(123456, 2, "en")).toBe("1234.56");
    expect(toInput(-1250, 2, "uk")).toBe("-12,50");
    expect(toInput(5, 3, "uk")).toBe("0,005");
    for (const v of [0, 1, 999, 1000, 1234567, 987654321]) {
      expect(parseMilli(toInput(v, 3, "en"))).toBe(v);
      expect(parseMilli(toInput(v, 3, "uk"))).toBe(v);
      expect(parseAmountKop(toInput(-v, 2, "en"))).toBe(-v || 0);
    }
  });
});

describe("todayInKyiv", () => {
  it("uses Kyiv's calendar date, not UTC", () => {
    expect(todayInKyiv(new Date("2026-12-31T22:30:00Z"))).toBe("2027-01-01"); // 00:30 in Kyiv
    expect(todayInKyiv(new Date("2026-07-01T20:59:00Z"))).toBe("2026-07-01"); // 23:59 summer time
  });
});

describe("formatAmount", () => {
  it("is formatUah without the currency", () => {
    expect(formatAmount(123456, "uk")).toBe("1 234,56");
    expect(formatAmount(123456, "en")).toBe("1,234.56");
  });
});
