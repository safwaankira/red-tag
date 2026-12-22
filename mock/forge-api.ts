/** Browser stand-in for the one thing the services take from @forge/api. */
export const route = (parts: TemplateStringsArray, ...values: Array<string | URLSearchParams>) => ({
  value: parts.reduce((out, part, i) => out + part + (i < values.length ? String(values[i]) : ''), ''),
});
