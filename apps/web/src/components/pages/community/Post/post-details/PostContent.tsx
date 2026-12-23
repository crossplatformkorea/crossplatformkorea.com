import { Children, Suspense, isValidElement, lazy, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { YouTubeEmbed } from '@/components/uis/YouTubeEmbed';
import { extractYouTubeVideoId } from '@/utils/youtube';
import { preprocessPostMarkdown } from '@/lib/postMarkup';
import { postHtmlPlugins } from '@/lib/postHtml';
import { useIsDarkTheme } from '@/hooks/useTheme';
import { codeBlockStyle } from './codeBlockStyle';

// Most posts have no code, so the highlighter only loads with the first block.
// If it cannot be loaded, the article still shows the code without colours.
const HighlightedCode = lazy(() =>
  import('./HighlightedCode').catch(() => ({
    default: ({ code }: { code: string; language: string; isDark: boolean }) => (
      <PlainCode code={code} />
    ),
  })),
);

function PlainCode({ code }: { code: string }) {
  return (
    <pre style={{ ...codeBlockStyle, overflow: 'auto', color: 'hsl(var(--foreground))' }}>
      <code>{code}</code>
    </pre>
  );
}

// Compare resolved origins: "//host" and look-alike hosts such as
// "https://crossplatformkorea.com.example" must still count as external.
function isExternalHref(href: string | undefined): boolean {
  if (!href || href.startsWith('#')) return false;
  try {
    return new URL(href, window.location.href).origin !== window.location.origin;
  } catch {
    return false;
  }
}

function codeText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? codeText(child.props.children)
        : typeof child === 'string' || typeof child === 'number'
          ? String(child)
          : '',
    )
    .join('');
}

export default function PostContent({
  content,
  youtubeUrl,
}: {
  content: string;
  youtubeUrl?: string;
}) {
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const primaryVideo = youtubeUrl ? extractYouTubeVideoId(youtubeUrl) : null;

  return (
    <div className="article-prose prose">
      {primaryVideo && (
        <div className="article-video">
          <YouTubeEmbed videoId={primaryVideo} />
        </div>
      )}
      <ReactMarkdown
        rehypePlugins={postHtmlPlugins}
        remarkPlugins={[remarkGfm]}
        components={{
          // Only links that leave the site open a new tab; in-article anchors stay put.
          a: ({ node: _node, children, ...props }) =>
            isExternalHref(props.href) ? (
              <a {...props} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <a {...props}>{children}</a>
            ),
          p: ({ node: _node, children, ...props }) => {
            const parts = Children.toArray(children).filter(
              (child) => typeof child !== 'string' || child.trim(),
            );
            const link =
              parts.length === 1 && isValidElement<{ href?: string }>(parts[0]) ? parts[0] : null;
            const href = link?.props.href;
            const videoId = href ? extractYouTubeVideoId(href) : null;
            // Only standalone video links become block embeds, avoiding divs inside paragraphs.
            if (videoId && videoId !== primaryVideo)
              return (
                <div className="article-video">
                  <YouTubeEmbed videoId={videoId} />
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-block text-xs"
                  >
                    {t('posts.watchOnYoutube')}
                  </a>
                </div>
              );
            return <p {...props}>{children}</p>;
          },
          // Block classification belongs to pre, so unlabelled code stays a block too.
          pre: ({ children }) => {
            const child = Children.toArray(children)[0];
            const code = isValidElement<{ className?: string; children?: ReactNode }>(child)
              ? child
              : null;
            const language = /language-([\w+-]+)/.exec(code?.props.className || '')?.[1] || 'text';
            const source = codeText(children).replace(/\n$/, '');
            return (
              <div className="article-code">
                <div className="article-code-label">{language}</div>
                <Suspense fallback={<PlainCode code={source} />}>
                  <HighlightedCode code={source} language={language} isDark={isDark} />
                </Suspense>
              </div>
            );
          },
          code: ({ node: _node, children, ...props }) => <code {...props}>{children}</code>,
          table: ({ node: _node, children, ...props }) => (
            <div
              className="article-table"
              tabIndex={0}
              role="region"
              aria-label={t('posts.tableLabel')}
            >
              <table {...props}>{children}</table>
            </div>
          ),
          img: ({ node: _node, ...props }) => <img {...props} loading="lazy" />,
          h1: ({ node: _node, children, ...props }) => <h2 {...props}>{children}</h2>,
        }}
      >
        {preprocessPostMarkdown(content)}
      </ReactMarkdown>
    </div>
  );
}
