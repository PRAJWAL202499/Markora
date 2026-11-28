// Converter for this repository's JSON wire schema domain; no new dependency.
// Ranges/patterns remain enforced by the shared runtime validators.
export function wireType(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'unknown' : 'never';
  const schema = value as Record<string, unknown>;
  if (schema.$ref) return 'WireSchemas[' + JSON.stringify(String(schema.$ref).split('/').at(-1)) + ']';
  if ('const' in schema) return JSON.stringify(schema.const);
  if (schema.enum) return (schema.enum as unknown[]).map(x => JSON.stringify(x)).join(' | ');
  for (const keyword of ['anyOf', 'oneOf']) if (schema[keyword] && !schema.type) return '(' + (schema[keyword] as unknown[]).map(wireType).join(' | ') + ')';
  if (Array.isArray(schema.type)) return schema.type.map(type => wireType({ ...schema, type })).join(' | ');
  if (schema.type === 'object' || schema.properties) {
    const required = schema.required as string[] | undefined;
    const fields = Object.entries((schema.properties ?? {}) as Record<string, unknown>).map(([key, field]) => JSON.stringify(key) + (required?.includes(key) ? '' : '?') + ': ' + wireType(field));
    if (schema.additionalProperties) fields.push('[key: string]: ' + wireType(schema.additionalProperties));
    return '{ ' + fields.join('; ') + ' }';
  }
  if (schema.type === 'array') return 'Array<' + wireType(schema.items ?? true) + '>';
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (schema.type === 'string' || schema.type === 'boolean' || schema.type === 'null') return String(schema.type);
  return 'unknown';
}
