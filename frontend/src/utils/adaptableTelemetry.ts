export interface AdaptableTelemetryField {
  key: string;
  attribute: string;
  label: string;
  value: string;
  updatedAt?: number;
}

const EXCLUDED_ATTRIBUTES = new Set(['video', 'alerts']);

function formatScalar(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '—';
    if (Math.abs(val) >= 100 || Number.isInteger(val)) return String(val);
    if (Math.abs(val) < 1 && Math.abs(val) > 0 && String(val).length > 8) return val.toFixed(5);
    return Number(val.toFixed(3)).toString();
  }
  if (typeof val === 'string') return val || '—';
  return JSON.stringify(val);
}

function humanizeKey(path: string): string {
  return path
    .split('.')
    .map((part) =>
      part
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase()),
    )
    .join(' · ');
}

function flattenObject(
  attribute: string,
  prefix: string,
  value: unknown,
  updatedAt: number | undefined,
  out: AdaptableTelemetryField[],
  depth = 0,
): void {
  if (value === null || value === undefined || depth > 4) {
    out.push({
      key: `${attribute}.${prefix}`,
      attribute,
      label: humanizeKey(prefix || attribute),
      value: formatScalar(value),
      updatedAt,
    });
    return;
  }

  if (Array.isArray(value)) {
    out.push({
      key: `${attribute}.${prefix}`,
      attribute,
      label: humanizeKey(prefix || attribute),
      value: value.map(formatScalar).join(', ') || '[]',
      updatedAt,
    });
    return;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return;
    for (const [k, v] of entries) {
      const nextPrefix = prefix ? `${prefix}.${k}` : k;
      flattenObject(attribute, nextPrefix, v, updatedAt, out, depth + 1);
    }
    return;
  }

  out.push({
    key: `${attribute}.${prefix || 'value'}`,
    attribute,
    label: humanizeKey(prefix || attribute),
    value: formatScalar(value),
    updatedAt,
  });
}

export function extractAdaptableFields(
  deviceData: Record<string, unknown> | undefined,
  attributeTimestamps?: Record<string, number | undefined>,
): AdaptableTelemetryField[] {
  if (!deviceData) return [];
  const fields: AdaptableTelemetryField[] = [];
  const attrs = Object.keys(deviceData).sort();
  for (const attr of attrs) {
    if (EXCLUDED_ATTRIBUTES.has(attr)) continue;
    const payload = deviceData[attr];
    if (payload === undefined) continue;
    flattenObject(attr, '', payload, attributeTimestamps?.[attr], fields);
  }
  return fields;
}
