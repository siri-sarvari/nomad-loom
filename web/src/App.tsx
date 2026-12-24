import { useEffect, useRef } from "react";
import {
  Box,
  Button,
  Container,
  CssBaseline,
  Link,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { ThemeProvider, useColorScheme } from "@mui/material/styles";
import {
  Link as RouterLink,
  Outlet,
  RouterProvider,
  useLocation,
} from "react-router";
import { jobsUrl, jobUrl, readRoute, registerUrl } from "./urls";
import { theme } from "./theme";

type AppRouter = Parameters<typeof RouterProvider>[0]["router"];

function Appearance() {
  const { mode, setMode } = useColorScheme();
  return (
    <Stack
      component="label"
      direction="row"
      spacing={1}
      sx={{ alignItems: "center" }}
    >
      <Typography variant="body2">Appearance</Typography>
      <Box
        component="select"
        value={mode ?? "system"}
        onChange={(event) =>
          setMode(event.target.value as NonNullable<typeof mode>)
        }
        sx={{
          font: "inherit",
          fontSize: "0.875rem",
          border: 1,
          borderColor: "divider",
          borderRadius: 1,
          p: 1,
          minHeight: 40,
          bgcolor: "background.paper",
          color: "text.primary",
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </Box>
    </Stack>
  );
}

export function Shell() {
  const location = useLocation();
  const route = readRoute(location);
  const selection = route && "namespace" in route ? route : undefined;
  const title = !route
    ? "Page not found"
    : route.page === "register"
      ? "Register job"
      : route.page === "version"
        ? route.id + " v" + route.version
        : route.page === "overview"
          ? route.id
          : "Jobs";
  const heading = useRef<HTMLHeadingElement>(null);
  const namespace = selection?.namespace;
  const pathname = location.pathname;
  useEffect(() => {
    document.title = title + " · Nomad Loom";
    heading.current?.focus();
  }, [title, pathname, namespace]);
  if (route?.page === "redirect") return null;
  return (
    <>
      <Link
        href="#main"
        sx={{
          position: "absolute",
          top: -100,
          left: 8,
          p: 1,
          bgcolor: "background.paper",
          "&:focus": { top: 8, zIndex: 1 },
        }}
      >
        Skip to content
      </Link>
      <Box
        component="header"
        sx={{
          bgcolor: "background.paper",
          borderBottom: 1,
          borderColor: "divider",
        }}
      >
        <Container maxWidth="lg">
          <Stack
            direction="row"
            sx={{ alignItems: "center", flexWrap: "wrap", gap: 2, py: 1.5 }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <Box
                component="svg"
                aria-hidden="true"
                viewBox="0 0 32 32"
                sx={{ width: 32, color: "primary.main" }}
              >
                <path
                  d="M3 27V5l14 14m12-14v22L15 13M11 27v-8M21 5v8"
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="4"
                  strokeLinejoin="round"
                />
              </Box>
              <Typography
                variant="h6"
                component="span"
                sx={{ fontWeight: 700 }}
              >
                Nomad Loom
              </Typography>
            </Stack>
            <Stack
              component="nav"
              aria-label="Main"
              direction="row"
              spacing={1}
              sx={{ mr: "auto" }}
            >
              <Button
                component={RouterLink}
                to={jobsUrl(selection)}
                aria-current={route?.page === "jobs" ? "page" : undefined}
                variant={selection ? "outlined" : "text"}
              >
                Jobs
              </Button>
              <Button
                component={RouterLink}
                to={registerUrl}
                aria-current={route?.page === "register" ? "page" : undefined}
                variant={route?.page === "register" ? "outlined" : "text"}
              >
                Register job
              </Button>
            </Stack>
            <Appearance />
          </Stack>
        </Container>
      </Box>
      <Container
        component="main"
        id="main"
        tabIndex={-1}
        maxWidth="lg"
        sx={{ py: 5 }}
      >
        {namespace && route?.page !== "jobs" && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ overflowWrap: "anywhere" }}
          >
            Namespace · {namespace}
          </Typography>
        )}
        <Typography
          component="h1"
          variant="h1"
          ref={heading}
          tabIndex={-1}
          sx={{
            mt: 1,
            mb: 3,
            width: "fit-content",
            maxWidth: "100%",
            overflowWrap: "anywhere",
          }}
        >
          {title}
        </Typography>
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Outlet />
        </Paper>
      </Container>
    </>
  );
}

export function RoutePlaceholder() {
  const route = readRoute(useLocation());
  return (
    <>
      {route?.page === "version" && (
        <Link component={RouterLink} to={jobUrl(route)}>
          Job overview
        </Link>
      )}
      {route?.page === "jobs" && route.q && (
        <Typography>Search · {route.q}</Typography>
      )}
      <Typography color="text.secondary">
        {route
          ? "This development build supports navigation only. Other registry screens are being built."
          : "Check the address or return to Jobs."}
      </Typography>
    </>
  );
}

export function App({ router }: { router: AppRouter }) {
  return (
    <ThemeProvider
      theme={theme}
      defaultMode="system"
      modeStorageKey="nomad-loom-mode"
    >
      <CssBaseline enableColorScheme />
      <RouterProvider router={router} useTransitions={false} />
    </ThemeProvider>
  );
}
