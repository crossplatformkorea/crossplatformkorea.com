import React, { useCallback } from 'react';
import { MentionsInput, Mention } from 'react-mentions';
import { useConvex } from 'convex/react';
import { api } from '@convex/_generated/api';
import { Id } from '@convex/_generated/dataModel';
import { cn, devConsole } from '../../lib/utils';
import { t } from '../../lib/i18n';

interface MentionInputProps {
  value: string;
  onChange: (value: string, mentionedUsers: Id<'users'>[]) => void;
  onSubmit?: () => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  rows?: number;
  maxLength?: number;
}

const CommentInput: React.FC<MentionInputProps> = ({
  value,
  onChange,
  onSubmit,
  placeholder = 'Write a comment…',
  disabled = false,
  className,
  rows = 3,
  maxLength = 3000,
}) => {
  const convex = useConvex();

  const handleChange = useCallback(
    (event: any, newValue: string, newPlainTextValue: string, mentions: any[]) => {
      // Apply character limit with automatic truncation
      let processedValue = newValue;
      if (maxLength && newPlainTextValue.length > maxLength) {
        // Find the last complete word to avoid cutting mentions in the middle
        const truncatedPlainText = newPlainTextValue.substring(0, maxLength);
        const lastSpaceIndex = truncatedPlainText.lastIndexOf(' ');
        const truncateLength = lastSpaceIndex > maxLength * 0.8 ? lastSpaceIndex : maxLength;

        // Count characters in the value with markup and truncate accordingly
        let plainCharCount = 0;
        let truncatedValue = '';

        for (let i = 0; i < newValue.length && plainCharCount < truncateLength; i++) {
          const char = newValue[i];
          truncatedValue += char;

          // Skip counting characters inside mention markup
          if (char === '@' && newValue.substring(i).match(/^@\[.*?\]\(.*?\)/)) {
            const markupMatch = newValue.substring(i).match(/^@\[([^\]]+)\]\([^)]+\)/);
            if (markupMatch) {
              const displayLength = markupMatch[1].length + 1; // +1 for the @
              if (plainCharCount + displayLength <= truncateLength) {
                truncatedValue += newValue.substring(i + 1, i + markupMatch[0].length);
                i += markupMatch[0].length - 1;
                plainCharCount += displayLength;
              } else {
                truncatedValue = truncatedValue.substring(0, truncatedValue.length - 1);
                break;
              }
            } else {
              plainCharCount++;
            }
          } else {
            plainCharCount++;
          }
        }

        processedValue = truncatedValue;
      }

      // Extract mentioned user IDs
      const mentionedUserIds: Id<'users'>[] = mentions.map((mention) => mention.id as Id<'users'>);
      onChange(processedValue, mentionedUserIds);
    },
    [onChange, maxLength],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        onSubmit?.();
      }
    },
    [onSubmit],
  );

  // Ask the server for each search, so members beyond the first few are found.
  // react-mentions drops answers that arrive after the search has changed.
  const findUsers = useCallback(
    (search: string, callback: (users: { id: string; display: string }[]) => void) => {
      convex
        .query(api.users.query.getAllUsersForMention, { search, limit: 4 })
        .then((users) =>
          callback(
            users.map((user) => ({ id: user._id, display: user.displayName || 'Anonymous' })),
          ),
        )
        .catch((error) => devConsole.error('Failed to load users to mention:', error));
    },
    [convex],
  );

  // Minimal inline styles - let CSS handle most styling
  const mentionInputStyles = {
    control: {
      fontSize: 14,
      fontWeight: 'normal',
    },
    '&multiLine': {
      control: {
        fontFamily: 'inherit',
        minHeight: rows * 24,
        maxHeight: rows * 24 * 3, // Allow up to 3x the initial height
        overflowY: 'auto' as const, // Enable scrolling
      },
      highlighter: {
        // Unseen, but the suggestion list is placed by the caret inside it.
        visibility: 'hidden' as const,
      },
      input: {
        outline: 'none',
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        fontSize: 'inherit',
        lineHeight: 'inherit',
        fontFamily: 'inherit',
        resize: 'none' as const,
        maxHeight: 'inherit',
        overflowY: 'auto' as const, // Enable scrolling for input
      },
    },
  };

  // GitHub-style mention styling - blue color like GitHub
  const mentionStyles = {
    color: '#0969da', // GitHub blue (will be overridden by CSS for dark mode)
    backgroundColor: 'transparent',
    fontWeight: '500',
    textDecoration: 'none',
  };

  return (
    <div className={cn('mentions', className)}>
      <MentionsInput
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={placeholder}
        a11ySuggestionsListLabel={t('comments.mentionSuggestions')}
        disabled={disabled}
        style={mentionInputStyles}
        singleLine={false}
        allowSuggestionsAboveCursor={false}
        allowSpaceInQuery={false}
      >
        <Mention
          trigger="@"
          data={findUsers}
          markup="@[__display__](__id__)"
          displayTransform={(id, display) => `@${display}`}
          style={mentionStyles}
          renderSuggestion={(suggestion, search, highlightedDisplay, index, focused) => (
            <div
              className={cn(
                'flex items-center gap-3 px-3 py-2.5 cursor-pointer text-sm transition-colors duration-150',
                'border-l-2 border-transparent bg-popover text-popover-foreground hover:bg-muted',
                focused && 'border-l-foreground bg-muted',
              )}
            >
              {/* GitHub-style avatar */}
              <div
                className={cn(
                  'w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold',
                  'bg-muted text-foreground',
                  focused && 'bg-foreground text-background',
                )}
              >
                {(suggestion.display || 'A').charAt(0).toUpperCase()}
              </div>

              {/* User name with search highlight */}
              <span className="flex-1 font-medium">{highlightedDisplay}</span>
            </div>
          )}
        />
      </MentionsInput>
    </div>
  );
};

export default CommentInput;
