import type { FilePreviewModel } from "../lib/filePreview";

export function FilePreview({ model }: { model: FilePreviewModel }) {
  if (model.kind === "table") {
    const width = Math.max(1, ...model.rows.map((row) => row.length));
    return (
      <div className="max-h-80 overflow-auto">
        <table className="min-w-full border-collapse text-left text-xs">
          <tbody>
            {model.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {Array.from({ length: width }, (_, columnIndex) => (
                  <td key={columnIndex} className="max-w-64 border border-line px-2 py-1.5 align-top">
                    <span className="block whitespace-pre-wrap break-words">{row[columnIndex] ?? ""}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (model.kind === "slides") {
    return (
      <div className="grid gap-3">
        {model.slides.map((slide, index) => (
          <section key={index} className="aspect-video overflow-auto rounded-xl border border-line bg-surface p-4 shadow-sm">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">Slide {index + 1}</p>
            <p className="whitespace-pre-wrap text-sm leading-6">{slide}</p>
          </section>
        ))}
      </div>
    );
  }
  if (model.kind === "html") {
    return <iframe className="h-72 w-full rounded-lg bg-white" sandbox="" srcDoc={model.html} title="Safe HTML preview" />;
  }
  return <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs leading-5">{model.text}</pre>;
}
