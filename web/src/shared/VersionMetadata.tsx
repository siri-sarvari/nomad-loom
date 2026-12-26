import type { ElementType } from "react";
import { Box, Chip, Stack, Typography } from "@mui/material";

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatRegisteredAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

export function RegisteredAt({ value }: { value: string }) {
  return (
    <time dateTime={value} title={value}>
      {formatRegisteredAt(value)}
    </time>
  );
}

export function VersionIdentity({
  version,
  label,
  isDefault = false,
  registeredAt,
  headingComponent = "span",
  headingVariant = "h6",
  showDefault = true,
}: {
  version: number;
  label?: string | null;
  isDefault?: boolean;
  registeredAt: string;
  headingComponent?: ElementType;
  headingVariant?: "body1" | "body2" | "h5" | "h6";
  showDefault?: boolean;
}) {
  return (
    <Stack spacing={1}>
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{ alignItems: "center", flexWrap: "wrap" }}
      >
        <Typography
          component={headingComponent}
          variant={headingVariant}
          sx={{ fontWeight: 650 }}
        >
          Version <Box component="span">{`v${version}`}</Box>
          {label && (
            <>
              {" · "}
              <Box component="span">{label}</Box>
            </>
          )}
        </Typography>
        {showDefault && isDefault && (
          <Chip
            label="Default"
            size="small"
            color="primary"
            variant="outlined"
            sx={{ height: 22, fontSize: "0.75rem" }}
          />
        )}
      </Stack>
      <Box
        component="dl"
        sx={{
          display: "grid",
          gridTemplateColumns: "auto minmax(0, 1fr)",
          columnGap: 1.5,
          rowGap: 0.25,
          m: 0,
        }}
      >
        <Typography component="dt" variant="body2" color="text.secondary">
          Registered
        </Typography>
        <Typography component="dd" variant="body2" sx={{ m: 0 }}>
          <RegisteredAt value={registeredAt} />
        </Typography>
      </Box>
    </Stack>
  );
}
