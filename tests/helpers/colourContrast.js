import { readColour, writeHex } from "../../src/theme/colourMath.js";

// Measures two colours against each other, for the palette tests. A value is "#RRGGBB" or an oklch one.
const hex = (value) => (value.startsWith("#") ? value : writeHex(readColour(value)));
const linear = (value) => [1, 3, 5]
  .map((i) => parseInt(hex(value).slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const gamma = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const luminance = (value) => linear(value).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

// The WCAG contrast of two colours: 1 (the same) to 21 (black on white).
export function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

// How a colour looks to a person with full red, green or blue blindness (Machado, Oliveira and Fernandes 2009).
const BLINDNESS = {
  red: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  green: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  blue: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]]
};
export const BLIND_KINDS = Object.keys(BLINDNESS);

export function seenWith(kind, value) {
  const rgb = linear(value);
  return `#${BLINDNESS[kind].map((row) => Math.min(1, Math.max(0, row.reduce((sum, k, i) => sum + k * rgb[i], 0))))
    .map((c) => Math.round(gamma(c) * 255).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

// The distance the eye sees (OKLab, times 100): 0 is the same colour, about 2 can just be told apart side by side,
// under about 10 is easily confused when the two are not next to each other.
export function distance(a, b) {
  const [p, q] = [a, b].map((value) => {
    const { l, c, h } = readColour(hex(value));
    return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
  });
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
