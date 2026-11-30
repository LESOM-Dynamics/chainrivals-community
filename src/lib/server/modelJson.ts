/**
 * Reads a JSON object or array out of a model reply: strips markdown fences and
 * any prose around the outermost brackets. Returns undefined when nothing parses
 * (e.g. the reply was cut off at the token limit).
 */
export function parseModelJson(text: string): unknown {
  const clean = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  try {
    return JSON.parse(clean);
  } catch {
    const match = clean.match(/[\[{][\s\S]*[\]}]/);
    if (!match) return undefined;
    try {
      return JSON.parse(match[0]);
    } catch {
      return undefined;
    }
  }
}
