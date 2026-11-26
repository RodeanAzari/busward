/**
 * Fills `{name}` placeholders in a string from the strings file. A placeholder with no value is
 * a programming error, so it throws rather than showing "{minutes}" to a student.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`No value for {${name}}`);
    return String(value);
  });
}
