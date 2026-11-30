import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { markdown } from "./Markdown.css";

/** Renders Claude's markdown (GitHub flavored); links open in a new tab */
export const Markdown = ({ children, className }: { children: string; className?: string }) => (
  <div className={className ? `${markdown} ${className}` : markdown}>
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}
    >
      {children}
    </ReactMarkdown>
  </div>
);
