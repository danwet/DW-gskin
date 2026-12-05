export function invoiceDetails(source: { lines?: unknown; vat?: unknown }) {
  const lines = Array.isArray(source.lines) ? source.lines.flatMap(line => {
    if (!line || typeof line.description !== "string" || !line.description.trim()) return [];
    return [{ description: line.description.trim(), amount: typeof line.amount === "number" && Number.isFinite(line.amount) ? line.amount : undefined }];
  }) : undefined;
  const vat = typeof source.vat === "number" && Number.isFinite(source.vat) ? source.vat : undefined;
  return { lines, vat };
}
