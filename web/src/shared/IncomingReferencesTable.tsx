import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
} from "@mui/material";
import { borderVars } from "../theme/cssVariables";
import { VersionLink } from "./VersionLink";

export type IncomingReference = {
  job_id: string;
  version: number;
  required_version: number;
};

export function IncomingReferencesTable({
  namespace,
  jobId,
  q,
  references,
}: {
  namespace: string;
  jobId: string;
  q: string;
  references: IncomingReference[];
}) {
  return (
    <TableContainer
      sx={{
        border: 1,
        borderColor: borderVars.strong,
        borderRadius: 1,
      }}
    >
      <Table size="small" aria-label="Incoming references">
        <TableHead>
          <TableRow>
            <TableCell scope="col" sx={{ fontWeight: 600 }}>
              Consumer
            </TableCell>
            <TableCell scope="col" sx={{ fontWeight: 600 }}>
              Requires
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {references.map((reference) => (
            <TableRow
              key={JSON.stringify([
                reference.job_id,
                reference.version,
                reference.required_version,
              ])}
            >
              <TableCell component="th" scope="row" sx={{ fontWeight: 400 }}>
                <VersionLink
                  target={{
                    namespace,
                    id: reference.job_id,
                    version: reference.version,
                    q,
                  }}
                />
              </TableCell>
              <TableCell>
                <VersionLink
                  target={{
                    namespace,
                    id: jobId,
                    version: reference.required_version,
                    q,
                  }}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
