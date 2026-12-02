import 'highlight.js/styles/github-dark.css';
import 'katex/dist/katex.min.css';
import { memo, useMemo, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import ReactMarkdown, { type ExtraProps } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { splitBlocks } from '@/core/markdown/blocks';

const remarkPlugins = [remarkGfm, remarkMath, remarkBreaks];
const rehypePlugins = [rehypeKatex, [rehypeHighlight, { ignoreMissing: true }]] as never;

function CodePre({ node, ...props }: ComponentPropsWithoutRef<'pre'> & ExtraProps) {
  void node;
  const ref = useRef<HTMLPreElement>(null);
  const [done, setDone] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        className="absolute right-2 top-2 rounded bg-ink-700/80 px-2 py-0.5 text-xs text-ink-100"
        onClick={async () => {
          await navigator.clipboard.writeText(ref.current?.innerText ?? '');
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        }}
      >
        {done ? '✓' : 'Copy'}
      </button>
      <pre ref={ref} {...props} />
    </div>
  );
}

/**
 * Картинки из ответа модели не подгружаются сами: адрес картинки может унести данные из чата (prompt injection / трекинг).
 * Вместо этого — обычная ссылка, которую пользователь открывает осознанно. Ссылки открываются без передачи Referrer.
 */
function SafeImg({ node, src, alt }: ComponentPropsWithoutRef<'img'> & ExtraProps) {
  void node;
  const href = typeof src === 'string' && /^https?:\/\//i.test(src) ? src : undefined;
  return (
    <span className="rounded bg-ink-800 px-1.5 py-0.5 text-xs text-ink-300">
      🖼 {alt || 'изображение'}
      {href && (
        <>
          {' · '}
          <a href={href} target="_blank" rel="noopener noreferrer nofollow">
            открыть
          </a>
        </>
      )}
    </span>
  );
}
function SafeLink({ node, ...props }: ComponentPropsWithoutRef<'a'> & ExtraProps) {
  void node;
  return <a {...props} target="_blank" rel="noopener noreferrer nofollow" />;
}

const components = { pre: CodePre, img: SafeImg, a: SafeLink };

/** Завершённый блок не меняется, пока стримится следующий — React.memo не даёт ему перерисоваться (нет мигания). */
const Block = memo(function Block({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
      {text}
    </ReactMarkdown>
  );
});

export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => splitBlocks(text), [text]);
  return (
    <div className="md">
      {blocks.map((b, i) => (
        <Block key={i} text={b} />
      ))}
    </div>
  );
}
