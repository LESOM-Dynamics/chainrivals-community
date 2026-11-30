/* localStorage wrapper — replaces window.storage from original */
export async function sg<T = unknown>(key: string): Promise<T | null> {
  try {
    const raw = localStorage.getItem(`cr_${key}`);
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
}

export async function ss(key: string, value: unknown): Promise<void> {
  try {
    localStorage.setItem(`cr_${key}`, JSON.stringify(value));
  } catch { /* quota exceeded, ignore */ }
}
