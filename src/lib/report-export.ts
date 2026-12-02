import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

export type ExportRow = {
  transaction_at: Date | string;
  book_name: string;
  type: string;
  amount: string;
  payment_mode: string;
  category: string | null;
  party: string | null;
  remarks: string | null;
  created_by: string;
};

function safeText(value: string | null | undefined): string {
  const text = value ?? "";
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export async function makeXlsx(
  rows: ExportRow[],
  workspaceName: string,
  from: string,
  to: string,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Daybook";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Ledger");
  sheet.addRow([safeText(workspaceName), `Period: ${from} – ${to}`]);
  sheet.addRow([]);
  sheet.addRow(["Date", "Daybook", "Flow", "Amount", "Payment mode", "Category", "Party", "Remarks", "Created by"]);
  for (const row of rows) {
    sheet.addRow([
      new Date(row.transaction_at).toISOString(),
      safeText(row.book_name),
      row.type,
      row.amount,
      row.payment_mode,
      safeText(row.category),
      safeText(row.party),
      safeText(row.remarks),
      safeText(row.created_by),
    ]);
  }
  sheet.getRow(1).font = { bold: true, size: 14, color: { argb: "FF0F4C81" } };
  sheet.getRow(3).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F4C81" } };
  sheet.columns = [
    { width: 23 }, { width: 24 }, { width: 14 }, { width: 16 },
    { width: 18 }, { width: 22 }, { width: 22 }, { width: 40 }, { width: 24 },
  ];
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function makePdf(
  rows: ExportRow[],
  workspaceName: string,
  from: string,
  to: string,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: "A4", margin: 40, bufferPages: false });
    const chunks: Buffer[] = [];
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("error", reject);
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.fontSize(17).fillColor("#0F4C81").text(safeText(workspaceName), { continued: false });
    document.moveDown(0.35);
    document.fontSize(9).fillColor("#475569").text(`Daybook ledger · ${from} to ${to}`);
    document.moveDown(1);
    for (const row of rows) {
      if (document.y > 740) document.addPage();
      const date = new Date(row.transaction_at).toISOString().replace("T", " ").slice(0, 16);
      document.fontSize(9).fillColor("#0F172A")
        .text(`${date}  |  ${row.type === "CASH_IN" ? "CASH IN" : "CASH OUT"}  |  ${row.amount}  |  ${row.payment_mode}`);
      const details = [row.book_name, row.category, row.party, row.remarks]
        .filter((value): value is string => Boolean(value))
        .map((value) => safeText(value))
        .join(" · ");
      if (details) document.fontSize(8).fillColor("#475569").text(details, { indent: 8 });
      document.moveDown(0.55);
      document.strokeColor("#E2E8F0").moveTo(40, document.y).lineTo(555, document.y).stroke();
      document.moveDown(0.45);
    }
    if (!rows.length) document.fontSize(10).fillColor("#475569").text("No transactions in this reporting period.");
    document.end();
  });
}
