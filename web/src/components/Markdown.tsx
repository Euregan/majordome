import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { markdown } from "./Markdown.css";

/**
 * Renders markdown as GitHub does, HTML included (bots wrap their comments in it, and image
 * uploads are <img> tags), sanitized with GitHub's allowlist since anyone can comment on a PR.
 * Links open in a new tab.
 */
export const Markdown = ({
  children,
  className,
}: {
  children: string;
  className?: string;
}) => (
  <div className={className ? `${markdown} ${className}` : markdown}>
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeRaw, rehypeSanitize]}
      components={{
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        ),
      }}
    >
      {children}
    </ReactMarkdown>
  </div>
);
