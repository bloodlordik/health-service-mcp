/**
 * Recursively strips null/undefined fields (and keeps numeric 0 / booleans / non-empty arrays)
 * to produce compact JSON for LLM context efficiency.
 */
export function compactJson(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) {
    return value.map((item) => compactJson(item)).filter((v) => v !== undefined);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || v === undefined) continue;
      const compacted = compactJson(v);
      if (compacted !== undefined) {
        out[k] = compacted;
      }
    }
    return out;
  }
  return value;
}

export function mcpJsonResponse(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(compactJson(data)),
      },
    ],
  };
}

export function mcpErrorResponse(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ error: message }),
      },
    ],
  };
}
