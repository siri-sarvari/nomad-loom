import { useEffect, useId, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  Typography,
} from "@mui/material";
import { getSource } from "../../api";
import { CodeEditor } from "../../shared/CodeEditor";
import { useNarrowLayout } from "../../shared/useNarrowLayout";
import { focusWithoutScroll, useViewportAnchor } from "../../shared/viewport";
import type { InspectionTarget } from "./VersionDetails";

export type SourceInput = "jobspec" | "variables";
type SourceData = { jobspec: string; variables: string };
type SourceState =
  | { status: "closed" }
  | { status: "loading" }
  | { status: "ready"; source: SourceData }
  | { status: "failed"; message: string };

function safeFilenameByte(byte: number) {
  return (
    (byte >= 0x30 && byte <= 0x39) ||
    (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) ||
    byte === 0x2d ||
    byte === 0x2e
  );
}

// Bang escapes survive browser download filename sanitization. Firefox rewrites
// `%` and Linux WebKit rewrites `~` to `_`. Escape `_` too so it remains
// unambiguous as the composite delimiter.
function filenamePart(value: string) {
  let encoded = "";
  for (const byte of new TextEncoder().encode(value)) {
    encoded += safeFilenameByte(byte)
      ? String.fromCharCode(byte)
      : "!" + byte.toString(16).toUpperCase().padStart(2, "0");
  }
  return encoded;
}

export function sourceFilename(
  target: InspectionTarget & { version: number },
  input: SourceInput,
) {
  const extension = input === "jobspec" ? "nomad" : "variables.json";
  return `${filenamePart(target.namespace)}_${filenamePart(target.id)}_v${target.version}.${extension}`;
}

function messageOf(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "Registry request failed.";
}

export function SourceViewer({
  target,
  version,
}: {
  target: InspectionTarget;
  version: number;
}) {
  const narrow = useNarrowLayout();
  const tabsId = useId();
  const jobspecTabId = `${tabsId}-jobspec`;
  const variablesTabId = `${tabsId}-variables`;
  const panelId = `${tabsId}-panel`;
  const [state, setState] = useState<SourceState>({ status: "closed" });
  const [activeInput, setActiveInput] = useState<SourceInput>("jobspec");
  const controllerRef = useRef<AbortController | null>(null);
  const attemptRef = useRef(0);
  const downloadUrls = useRef(new Set<string>());
  const sectionRef = useRef<HTMLDivElement>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const focusAfterLoad = useRef(false);
  const identity = `${target.namespace} / ${target.id} v${version}`;
  useViewportAnchor(sectionRef);

  useEffect(() => {
    const urls = downloadUrls.current;
    return () => {
      attemptRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!focusAfterLoad.current) return;
    if (state.status === "ready") {
      focusAfterLoad.current = false;
      focusWithoutScroll(regionRef.current);
    } else if (state.status === "failed") {
      focusAfterLoad.current = false;
      focusWithoutScroll(errorRef.current);
    }
  }, [state]);

  function loadSource() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const attempt = ++attemptRef.current;
    focusAfterLoad.current = true;
    setState({ status: "loading" });
    getSource(
      { namespace: target.namespace, id: target.id, version },
      controller.signal,
    ).then(
      (source) => {
        if (attemptRef.current !== attempt || controller.signal.aborted) return;
        controllerRef.current = null;
        setState({ status: "ready", source });
      },
      (error: unknown) => {
        if (attemptRef.current !== attempt || controller.signal.aborted) return;
        controllerRef.current = null;
        setState({ status: "failed", message: messageOf(error) });
      },
    );
  }

  function openSource() {
    loadSource();
  }

  function closeSource() {
    attemptRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    focusAfterLoad.current = false;
    for (const url of downloadUrls.current) URL.revokeObjectURL(url);
    downloadUrls.current.clear();
    setActiveInput("jobspec");
    setState({ status: "closed" });
  }

  function downloadActiveInput() {
    if (state.status !== "ready") return;
    const filename = sourceFilename(
      { namespace: target.namespace, id: target.id, version },
      activeInput,
    );
    const content =
      activeInput === "jobspec" ? state.source.jobspec : state.source.variables;
    const blob = new Blob([content], {
      type:
        activeInput === "jobspec"
          ? "text/plain;charset=utf-8"
          : "application/json",
    });
    const url = URL.createObjectURL(blob);
    downloadUrls.current.add(url);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }

  const open = state.status !== "closed";
  const emptyVariables =
    state.status === "ready" && state.source.variables === "{}";
  return (
    <Box
      ref={sectionRef}
      component="section"
      aria-label="Source"
      sx={{ pt: 1, borderTop: 1, borderColor: "divider", minWidth: 0 }}
    >
      <Stack spacing={1.5}>
        <Stack
          direction={narrow ? "column" : "row"}
          spacing={1.5}
          useFlexGap
          sx={{
            alignItems: narrow ? "flex-start" : "center",
            flexWrap: "wrap",
            justifyContent: "space-between",
          }}
        >
          <Box>
            <Typography variant="h6" component="h3" sx={{ fontWeight: 600 }}>
              Source
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Namespace: {target.namespace} · Job: {target.id}
            </Typography>
          </Box>
          <Tooltip
            title="Original inputs may contain unmasked sensitive values."
            describeChild
          >
            <Button
              type="button"
              variant="outlined"
              size="small"
              onClick={open ? closeSource : openSource}
            >
              {open ? "Hide source" : "View source"}
            </Button>
          </Tooltip>
        </Stack>
        {state.status !== "closed" && (
          <Box
            ref={regionRef}
            tabIndex={-1}
            role="region"
            aria-label={`Source for ${identity}`}
          >
            {state.status === "loading" && (
              <Stack spacing={1.5}>
                <Skeleton variant="rounded" height={48} aria-hidden="true" />
                <Box sx={{ position: "relative" }}>
                  <Skeleton variant="rounded" height={360} aria-hidden="true" />
                  <Typography
                    role="status"
                    color="text.secondary"
                    sx={{ position: "absolute", top: 8, left: 8 }}
                  >
                    Loading source…
                  </Typography>
                </Box>
                <Skeleton variant="rounded" height={40} aria-hidden="true" />
              </Stack>
            )}
            {state.status === "failed" && (
              <Alert
                ref={errorRef}
                tabIndex={-1}
                severity="error"
                action={
                  <Button color="inherit" size="small" onClick={openSource}>
                    Retry source
                  </Button>
                }
              >
                Could not load source. {state.message}
              </Alert>
            )}
            {state.status === "ready" && (
              <Stack spacing={1.5}>
                <Tabs
                  value={activeInput}
                  onChange={(_, value: SourceInput) => setActiveInput(value)}
                  aria-label="Original inputs"
                  sx={{ borderBottom: 1, borderColor: "divider" }}
                >
                  <Tab
                    value="jobspec"
                    label="Jobspec"
                    id={jobspecTabId}
                    aria-controls={panelId}
                  />
                  <Tab
                    value="variables"
                    label="Variables"
                    id={variablesTabId}
                    aria-controls={panelId}
                  />
                </Tabs>
                <Box
                  role="tabpanel"
                  id={panelId}
                  aria-labelledby={
                    activeInput === "jobspec" ? jobspecTabId : variablesTabId
                  }
                >
                  <Stack spacing={1.5}>
                    <CodeEditor
                      label={
                        activeInput === "jobspec"
                          ? "Original jobspec HCL"
                          : "Variable values JSON"
                      }
                      value={
                        activeInput === "jobspec"
                          ? state.source.jobspec
                          : state.source.variables
                      }
                      readOnly
                      language={activeInput === "jobspec" ? "hcl" : "json"}
                      height={360}
                    />
                    <Stack
                      direction={narrow ? "column" : "row"}
                      spacing={1.5}
                      useFlexGap
                      sx={{
                        alignItems: narrow ? "flex-start" : "center",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                      }}
                    >
                      {activeInput === "variables" && emptyVariables ? (
                        <Typography variant="body2" color="text.secondary">
                          No separate variable values were supplied.
                        </Typography>
                      ) : (
                        <Box sx={{ flexGrow: 1 }} />
                      )}
                      <Button
                        type="button"
                        variant="contained"
                        size="small"
                        onClick={downloadActiveInput}
                      >
                        {activeInput === "jobspec"
                          ? "Download jobspec"
                          : emptyVariables
                            ? "Download {}"
                            : "Download variables"}
                      </Button>
                    </Stack>
                  </Stack>
                </Box>
              </Stack>
            )}
          </Box>
        )}
      </Stack>
    </Box>
  );
}
