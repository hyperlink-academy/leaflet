export function tableCellWidthSample(text: string): string | undefined {
  let sample = "";
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length > sample.length) sample = trimmed;
  }
  return sample.slice(0, 128) || undefined;
}
