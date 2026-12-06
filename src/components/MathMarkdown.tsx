import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'

export interface MathMarkdownProps {
  content: string
  className?: string
}

const markdownComponents: Components = {
  h1: ({ children }) => (
    <h1 className="mt-6 mb-3 text-2xl font-semibold tracking-tight text-slate-100 first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-5 mb-2.5 text-xl font-semibold tracking-tight text-slate-100 first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-4 mb-2 text-lg font-medium text-emerald-300 first:mt-0">
      {children}
    </h3>
  ),
  p: ({ children }) => (
    <p className="mb-3.5 leading-relaxed text-slate-200 last:mb-0">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="mb-3.5 list-disc space-y-1.5 pl-5 text-slate-200 marker:text-emerald-400">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-3.5 list-decimal space-y-1.5 pl-5 text-slate-200 marker:text-amber-300">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-4 rounded-r-lg border-l-2 border-emerald-400/70 bg-emerald-500/5 py-2.5 pr-4 pl-4 text-slate-300 italic">
      {children}
    </blockquote>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-slate-100">{children}</strong>
  ),
  em: ({ children }) => <em className="text-slate-200 italic">{children}</em>,
  hr: () => <hr className="my-5 border-white/10" />,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-emerald-400 underline decoration-emerald-400/40 underline-offset-2 transition-colors hover:text-emerald-300"
    >
      {children}
    </a>
  ),
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-xl border border-white/10 bg-[#0B0F17] p-4 text-sm leading-relaxed text-slate-200">
      {children}
    </pre>
  ),
  code: ({ className, children, ...props }) => {
    const isBlock = Boolean(className)
    if (isBlock) {
      return (
        <code className={`font-mono text-sm text-emerald-200 ${className ?? ''}`} {...props}>
          {children}
        </code>
      )
    }
    return (
      <code
        className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[0.88em] text-amber-300"
        {...props}
      >
        {children}
      </code>
    )
  },
}

export function MathMarkdown({ content, className = '' }: MathMarkdownProps) {
  return (
    <div
      className={`select-text text-[15px] leading-relaxed text-slate-200 [overflow-wrap:anywhere] ${className}`.trim()}
    >
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={markdownComponents}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
