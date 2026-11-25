import writeExcelFile from "write-excel-file/node";

export const XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** One cell: text or a number, written as a real cell of that type (never a formula, whatever the text starts with). */
export type XlsxCell = string | number | null;

/**
 * A workbook with one sheet as bytes: a bold header row, then the rows. Text goes in as text cells, so a project title that
 * begins with "=" or "+" is shown as written and is not evaluated by Excel (the formula-injection trap of CSV files).
 */
export async function toXlsx(headers: readonly string[], rows: readonly (readonly XlsxCell[])[], widths: readonly number[] = []): Promise<Buffer> {
  const header = headers.map((value) => ({ value, type: String, fontWeight: "bold" as const }));
  const body = rows.map((row) => row.map((value) => (typeof value === "number" ? { value, type: Number } : { value: value ?? "", type: String })));
  return writeExcelFile([header, ...body], { columns: headers.map((_, i) => (widths[i] ? { width: widths[i] } : {})) }).toBuffer();
}
