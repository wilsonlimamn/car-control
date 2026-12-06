import React, { useState } from 'react';

interface ExpandableTextProps {
  text: string;
  className?: string;
  lines?: 1 | 2;
  as?: 'span' | 'h2' | 'h3' | 'h4' | 'p' | 'div';
}

/**
 * Displays clamped/truncated text that reveals its complete content on tap/click.
 */
export const ExpandableText: React.FC<ExpandableTextProps> = ({
  text,
  className = '',
  lines = 1,
  as = 'span',
}) => {
  const [expanded, setExpanded] = useState(false);

  const clampClass = expanded
    ? 'whitespace-normal break-words'
    : lines === 2
    ? 'cockpit-clamp-2'
    : 'truncate';

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded((prev) => !prev);
  };

  const Tag = as;

  return (
    <Tag
      title={text}
      onClick={handleToggle}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          setExpanded((prev) => !prev);
        }
      }}
      className={`${clampClass} cursor-pointer ${className}`}
    >
      {text}
    </Tag>
  );
};
