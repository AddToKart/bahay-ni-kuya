// A small original 5x7 bitmap alphabet (CC0) so headings are real pixel art without
// shipping or fetching a web font.

const GLYPHS: Record<string, string> = {
  A: "01110 10001 10001 11111 10001 10001 10001",
  B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01110 10001 10000 10000 10000 10001 01110",
  D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111",
  F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01110 10001 10000 10111 10001 10001 01111",
  H: "10001 10001 10001 11111 10001 10001 10001",
  I: "111 010 010 010 010 010 111",
  J: "00111 00010 00010 00010 00010 10010 01100",
  K: "10001 10010 10100 11000 10100 10010 10001",
  L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001",
  N: "10001 11001 10101 10101 10011 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110",
  P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101",
  R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110",
  T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110",
  V: "10001 10001 10001 10001 10001 01010 00100",
  W: "10001 10001 10001 10101 10101 11011 10001",
  X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100",
  Z: "11111 00001 00010 00100 01000 10000 11111",
  " ": "000 000 000 000 000 000 000",
};

/** Replace an element's text with pixel lettering; the text stays as its accessible name. */
export function pixelate(el: HTMLElement, text: string, scale: number): void {
  let x = 0;
  let path = "";
  for (const char of text.toUpperCase()) {
    const rows = (GLYPHS[char] ?? GLYPHS[" "]!).split(" ");
    rows.forEach((row, y) => {
      for (let i = 0; i < row.length; i++) if (row[i] === "1") path += `M${x + i} ${y}h1v1h-1z`;
    });
    x += rows[0]!.length + 1;
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "pixel-text");
  svg.setAttribute("viewBox", `0 0 ${x - 1} 7`);
  svg.setAttribute("width", String((x - 1) * scale));
  svg.setAttribute("height", String(7 * scale));
  svg.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", path);
  svg.appendChild(shape);
  el.replaceChildren(svg);
  el.setAttribute("aria-label", text);
}

export function pixelateHeadings(): void {
  document.querySelectorAll<HTMLElement>("[data-pixel]").forEach((el) => {
    pixelate(el, el.dataset.pixel!, el.classList.contains("logo") ? 3 : 2);
  });
}
