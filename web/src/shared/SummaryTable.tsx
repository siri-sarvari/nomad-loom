import type { ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
} from "@mui/material";

export type SummaryRow = { label: string; value: ReactNode };

export function SummaryTable({
  label,
  rows,
}: {
  label: string;
  rows: readonly SummaryRow[];
}) {
  return (
    <TableContainer>
      <Table
        size="small"
        aria-label={label}
        sx={{
          "& .MuiTableCell-root": {
            py: 1,
            verticalAlign: "top",
            borderBottom: 1,
            borderBottomColor: "divider",
          },
          "& tr:last-of-type .MuiTableCell-root": { borderBottom: 0 },
          "& th": {
            width: { xs: "42%", sm: "30%" },
            pl: 0,
            color: "text.secondary",
            fontWeight: 500,
            whiteSpace: "normal",
          },
          "& td": { pr: 0, overflowWrap: "anywhere" },
        }}
      >
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.label}>
              <TableCell component="th" scope="row">
                {row.label}
              </TableCell>
              <TableCell>{row.value}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
