export function cssRgb(hex: string) {
  const value = hex.replace("#", "");
  const [red, green, blue] = [0, 2, 4].map((index) =>
    parseInt(value.slice(index, index + 2), 16),
  );
  return `rgb(${red}, ${green}, ${blue})`;
}
