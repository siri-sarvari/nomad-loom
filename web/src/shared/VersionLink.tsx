import { Link } from "@mui/material";
import { Link as RouterLink } from "react-router";
import { versionUrl, type Version } from "../urls";
export function VersionLink({ target }: { target: Version }) {
  return (
    <Link component={RouterLink} to={versionUrl(target)}>
      {target.id} v{target.version}
    </Link>
  );
}
