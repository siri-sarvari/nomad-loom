// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CodeEditor, diagnosticRange } from "./CodeEditor";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = function () {
    return {
      length: 0,
      item: () => null,
      [Symbol.iterator]: function* () {
        // Empty list.
      },
    } as unknown as DOMRectList;
  };
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

afterEach(cleanup);

function documentedRange(doc: string, line: number, column?: number) {
  const state = EditorState.create({ doc });
  const range = diagnosticRange(state, { line, column });
  expect(range.from).toBeGreaterThanOrEqual(0);
  expect(range.to).toBeGreaterThanOrEqual(range.from);
  expect(range.to).toBeLessThanOrEqual(state.doc.length);
  return { ...range, text: state.sliceDoc(range.from, range.to) };
}

it("marks the grapheme at the reported column instead of the line start", () => {
  const doc = 'job "catalog" {\n  unknown = true\n}';
  const range = documentedRange(doc, 2, 3);
  expect(range.text).toBe("u");
  expect(range.from).toBe(doc.indexOf("unknown"));
  expect(range.to).toBe(doc.indexOf("unknown") + 1);
});

it("clamps columns, lines and empty lines to valid ranges", () => {
  const doc = "ab\n\nxyz";
  expect(documentedRange(doc, 1, 1).text).toBe("a");
  expect(documentedRange(doc, 1, 2).text).toBe("b");
  expect(documentedRange(doc, 1, 3).text).toBe("b");
  expect(documentedRange(doc, 1, 99).text).toBe("b");
  expect(documentedRange(doc, 3, 99).text).toBe("z");
  expect(documentedRange(doc, 1).text).toBe("a");
  expect(documentedRange(doc, 1, 0).text).toBe("a");
  expect(documentedRange(doc, 0, 1).text).toBe("a");
  expect(documentedRange(doc, 2, 1)).toEqual({
    from: 3,
    to: 3,
    text: "",
  });
  expect(documentedRange(doc, 9, 1).text).toBe("x");
});

it("maps Unicode grapheme columns to complete UTF-16 ranges", () => {
  const doc = '{"e\u0301":"😀","x":}';
  expect(documentedRange(doc, 1, 3)).toMatchObject({
    text: "e\u0301",
    from: 2,
    to: 4,
  });
  expect(documentedRange(doc, 1, 7)).toMatchObject({
    text: "😀",
    from: 7,
    to: 9,
  });
  expect(documentedRange(doc, 1, 14).text).toBe("}");
  expect(documentedRange(doc, 1, 99).text).toBe("}");

  const family = "👩\u200d👩\u200d👧\u200d👦";
  const joined = `${family}x`;
  expect(documentedRange(joined, 1, 1)).toMatchObject({
    text: family,
    from: 0,
    to: family.length,
  });
  expect(documentedRange(joined, 1, 2).text).toBe("x");
  expect(documentedRange("a\n😀\nb", 2, 1)).toMatchObject({
    text: "😀",
    from: 2,
    to: 4,
  });
  expect(documentedRange("a\r\nb", 2, 1).text).toBe("b");
});

it("renders CodeMirror diagnostic decorations at the reported graphemes", async () => {
  const { container } = render(
    <CodeEditor
      label="Variables JSON"
      language="json"
      value={'{"e\u0301":"😀","x":}'}
      diagnostics={[
        { line: 1, column: 7, message: "Check the value." },
        { line: 1, column: 14, message: "Unexpected token." },
      ]}
    />,
  );

  await waitFor(() => {
    expect(
      Array.from(
        container.querySelectorAll(".cm-lintRange-error"),
        (element) => element.textContent,
      ),
    ).toEqual(["😀", "}"]);
  });
});

it("renders an empty-line diagnostic as a point without an invalid range", async () => {
  const { container } = render(
    <CodeEditor
      label="HCL jobspec"
      value={"ab\n\nxyz"}
      diagnostics={[{ line: 2, column: 1, message: "Check this line." }]}
    />,
  );

  await waitFor(() => {
    const lines = container.querySelectorAll(".cm-line");
    expect(lines[1]?.querySelector(".cm-lintPoint-error")).not.toBeNull();
    expect(container.querySelector(".cm-lintRange-error")).toBeNull();
  });
});

it("applies syntax highlighting to HCL and JSON source", async () => {
  const { container, rerender } = render(
    <CodeEditor
      label="Original jobspec HCL"
      language="hcl"
      readOnly
      value={
        'variable "replicas" { type = number }\njob "api" {\n  namespace = "default"\n}\n'
      }
    />,
  );

  await waitFor(() => {
    const tokens = Array.from(container.querySelectorAll(".cm-line span"));
    expect(tokens.length).toBeGreaterThan(3);
    expect(tokens.some((token) => token.className.length > 0)).toBe(true);
  });

  rerender(
    <CodeEditor
      label="Variable values JSON"
      language="json"
      readOnly
      value={'{"serial":9007199254740993,"enabled":true}'}
    />,
  );
  await waitFor(() => {
    const tokens = Array.from(container.querySelectorAll(".cm-line span"));
    expect(tokens.length).toBeGreaterThan(3);
    expect(tokens.some((token) => token.className.length > 0)).toBe(true);
  });
});

it("keeps the current language when readOnly changes after a language switch", async () => {
  const value = '{"serial":9007199254740993,"enabled":true}';
  const { container, rerender } = render(
    <CodeEditor
      label="Source"
      language="hcl"
      value={'job "api" {}'}
      readOnly
    />,
  );
  rerender(
    <CodeEditor label="Source" language="json" value={value} readOnly />,
  );
  await waitFor(() => {
    expect(container.querySelector(".cm-content")?.textContent).toBe(value);
  });
  const expected = container.querySelector(".cm-content")!.innerHTML;

  rerender(
    <CodeEditor
      label="Source"
      language="json"
      value={value}
      readOnly={false}
    />,
  );
  await waitFor(() => {
    expect(container.querySelector(".cm-content")!.innerHTML).toBe(expected);
  });
});

it("supports a fixed viewer height for stable layouts", () => {
  const { container } = render(
    <CodeEditor label="Read only" readOnly height={240} value="job {}" />,
  );
  const host = container.firstElementChild as HTMLElement;
  const style = getComputedStyle(host);
  expect(style.height).toBe("240px");
  expect(style.minHeight).toBe("240px");
  expect(style.maxHeight).toBe("240px");
});
