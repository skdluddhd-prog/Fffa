import {Fragment, useState, type ReactNode} from 'react';
import {Check, Copy} from 'lucide-react';

interface CodeBlockProps {
  language: string;
  code: string;
}

function CodeBlock({language, code}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] dark:border-[#232938] dark:bg-[#0D1017]">
      <div className="flex items-center justify-between border-b border-[#E4E7EC] px-3.5 py-1.5 text-xs dark:border-[#232938]">
        <span className="font-mono text-[#525866] dark:text-[#9CA3AF]">
          {language || 'text'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium text-[#474D59] transition-colors hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-[#111318] dark:text-[#E5E7EB]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInlineFormatting(text: string): ReactNode[] {
  // Tokenize `inline code` and **bold** safely without any raw HTML injection
  const tokens = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded border border-[#E4E7EC] bg-[#F3F4F6] px-1.5 py-0.5 font-mono text-[12px] text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#E5E7EB]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-[#111318] dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{token}</Fragment>;
  });
}

function renderBlock(paragraph: string, keyPrefix: string): ReactNode {
  const trimmed = paragraph.trim();
  if (!trimmed) return null;

  if (/^---+$/.test(trimmed)) {
    return <hr key={keyPrefix} className="my-3 border-[#E4E7EC] dark:border-[#232938]" />;
  }

  const lines = trimmed.split('\n');

  // Single-line Markdown heading
  if (lines.length === 1) {
    if (trimmed.startsWith('### ')) {
      return (
        <h4
          key={keyPrefix}
          className="pt-1 font-display text-sm font-semibold text-[#111318] dark:text-white"
        >
          {renderInlineFormatting(trimmed.slice(4))}
        </h4>
      );
    }
    if (trimmed.startsWith('## ')) {
      return (
        <h3
          key={keyPrefix}
          className="pt-1 font-display text-base font-semibold text-[#111318] dark:text-white"
        >
          {renderInlineFormatting(trimmed.slice(3))}
        </h3>
      );
    }
    if (trimmed.startsWith('# ')) {
      return (
        <h2
          key={keyPrefix}
          className="pt-1 font-display text-lg font-semibold text-[#111318] dark:text-white"
        >
          {renderInlineFormatting(trimmed.slice(2))}
        </h2>
      );
    }
  }

  // Unordered bullet list
  if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
    return (
      <ul key={keyPrefix} className="list-disc space-y-1.5 pl-5">
        {lines.map((line, lIndex) => (
          <li key={lIndex}>{renderInlineFormatting(line.replace(/^\s*[-*]\s+/, ''))}</li>
        ))}
      </ul>
    );
  }

  // Ordered list
  if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
    return (
      <ol key={keyPrefix} className="list-decimal space-y-1.5 pl-5">
        {lines.map((line, lIndex) => (
          <li key={lIndex}>{renderInlineFormatting(line.replace(/^\s*\d+\.\s+/, ''))}</li>
        ))}
      </ol>
    );
  }

  return (
    <p key={keyPrefix} className="whitespace-pre-wrap">
      {lines.map((line, idx) => (
        <Fragment key={idx}>
          {idx > 0 && <br />}
          {renderInlineFormatting(line)}
        </Fragment>
      ))}
    </p>
  );
}

export function MessageRenderer({content}: {content: string}) {
  if (!content) return null;

  // Split by fenced code blocks safely using React bindings only
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-sm leading-relaxed">
      {segments.map((segment, index) => {
        if (segment.startsWith('```') && segment.endsWith('```')) {
          const inner = segment.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const language = firstNewline === -1 ? '' : inner.slice(0, firstNewline).trim();
          const code = firstNewline === -1 ? inner : inner.slice(firstNewline + 1);
          return <CodeBlock key={index} language={language} code={code} />;
        }

        const paragraphs = segment.split(/\n{2,}/).filter((p) => p.trim().length > 0);
        return paragraphs.map((paragraph, pIndex) =>
          renderBlock(paragraph, `${index}-${pIndex}`),
        );
      })}
    </div>
  );
}
