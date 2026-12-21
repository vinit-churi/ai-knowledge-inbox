import { isSafeHttpUrl } from "../lib/url";

interface ExternalLinkProps {
  href: string | null;
  children: string;
}

// Renders plain text instead of a link when the URL is not http(s).
export function ExternalLink({ href, children }: ExternalLinkProps) {
  if (!isSafeHttpUrl(href)) return <span>{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-indigo-700 underline hover:text-indigo-900 focus-visible:outline-2 focus-visible:outline-indigo-500"
    >
      {children}
    </a>
  );
}
