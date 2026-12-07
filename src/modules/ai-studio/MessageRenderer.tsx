import {useState} from 'react';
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
        return paragraphs.map((paragraph, pIndex) => {
          const lines = paragraph.split('\n');
          const isList = lines.every(
            (l) => l.trim().startsWith('- ') || l.trim().startsWith('* '),
          );

          if (isList) {
            return (
              <ul key={`${index}-${pIndex}`} className="list-disc space-y-1 pl-5">
                {lines.map((line, lIndex) => (
                  <li key={lIndex}>{line.trim().slice(2)}</li>
                ))}
              </ul>
            );
          }

          return (
            <p key={`${index}-${pIndex}`} className="whitespace-pre-wrap">
              {paragraph}
            </p>
          );
        });
      })}
    </div>
  );
}
