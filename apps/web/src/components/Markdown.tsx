import React, { type ComponentPropsWithoutRef, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { AlertCircle, CheckCircle2, Info, Lightbulb, TriangleAlert } from "lucide-react";

function textFromNode(value: ReactNode): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textFromNode).join("");
  if (value && typeof value === "object" && "props" in value) {
    return textFromNode((value as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

const calloutPattern = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][+-]?[ \t]*(.*?)(?:\n|$)/i;
const calloutTypes = /^(NOTE|TIP|IMPORTANT|WARNING|CAUTION)$/;

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    blockquote: [
      ...(defaultSchema.attributes?.blockquote ?? []),
      ["dataCallout", calloutTypes],
      "dataCalloutTitle",
    ],
  },
};

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: { hProperties?: Record<string, string> };
}

function remarkCallouts() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      if (node.type === "blockquote") {
        const firstText = node.children?.[0]?.children?.find((child) => child.type === "text");
        const match = firstText?.value?.match(calloutPattern);
        if (firstText && match) {
          const type = (match[1] ?? "NOTE").toUpperCase();
          const title = (match[2] || type).trim();
          firstText.value = firstText.value?.slice(match[0].length) ?? "";
          node.data = {
            ...node.data,
            hProperties: {
              ...node.data?.hProperties,
              dataCallout: type,
              dataCalloutTitle: title,
            },
          };
        }
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

function remarkChatBreaks() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      if (node.children) {
        node.children = node.children.flatMap((child) => {
          if (child.type !== "text" || !child.value?.includes("\n")) return [child];
          return child.value.split("\n").flatMap((part, index, parts) => [
            { type: "text", value: part },
            ...(index < parts.length - 1 ? [{ type: "break" }] : []),
          ]);
        });
        node.children.forEach(visit);
      }
    };
    visit(tree);
  };
}

function Blockquote({ children, ...props }: ComponentPropsWithoutRef<"blockquote">) {
  const text = textFromNode(children);
  const properties = props as Record<string, unknown>;
  const callout = properties["data-callout"] ?? properties.dataCallout;
  const calloutTitle = properties["data-callout-title"] ?? properties.dataCalloutTitle;
  const fallbackMatch = text.match(calloutPattern);
  if (!callout && !fallbackMatch) return <blockquote {...props}>{children}</blockquote>;
  const type = String(callout ?? fallbackMatch?.[1] ?? "NOTE").toUpperCase();
  const title = String(calloutTitle ?? fallbackMatch?.[2] ?? type);
  const icon =
    type === "TIP" ? (
      <Lightbulb size={16} />
    ) : type === "WARNING" ? (
      <TriangleAlert size={16} />
    ) : type === "CAUTION" ? (
      <AlertCircle size={16} />
    ) : type === "IMPORTANT" ? (
      <CheckCircle2 size={16} />
    ) : (
      <Info size={16} />
    );
  return (
    <aside className={`callout callout-${type.toLowerCase()}`} aria-label={`${type}: ${title}`}>
      <strong className="callout-title">
        {icon}
        {title}
      </strong>
      <div className="callout-body">{children}</div>
    </aside>
  );
}

export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, remarkCallouts, remarkChatBreaks]}
        rehypePlugins={[[rehypeSanitize, sanitizeSchema], rehypeKatex]}
        components={{
          a: ({ children: linkChildren, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer noopener">
              {linkChildren}
            </a>
          ),
          input: (props) => <input {...props} disabled />,
          img: ({ src, alt }) => {
            const safeSource = typeof src === "string" && src.startsWith("/api/files/") ? src : "";
            return safeSource
              ? <img src={safeSource} alt={alt ?? ""} loading="lazy" />
              : <span className="markdown-image-blocked">[{alt || "remote image blocked"}]</span>;
          },
          blockquote: Blockquote,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
