import { BookOpen, Check, Star, ThumbsUp, X } from 'lucide-react';
import { CHESS_RATINGS, ChessRatingId } from '../../theme/nordic';

interface ChessRatingGlyphProps {
  ratingId: ChessRatingId;
  size?: 'sm' | 'md';
}

/**
 * Renders the crisp official Chess.com move-classification glyph inside rating badges:
 * - Book: crisp BookOpen icon
 * - Excellent: crisp ThumbsUp icon (non-emoji)
 * - Good: crisp Check tick icon
 * - Best: filled Star icon
 * - Miss: crisp X icon
 * - Brilliant / Great / Inaccuracy / Mistake / Blunder: crisp JetBrains Mono symbol
 */
export function ChessRatingGlyph({ ratingId, size = 'md' }: ChessRatingGlyphProps) {
  const iconCls = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  switch (ratingId) {
    case 'book':
      return <BookOpen className={`${iconCls} stroke-[2.3]`} aria-hidden="true" />;
    case 'excellent':
      return <ThumbsUp className={`${iconCls} stroke-[2.3]`} aria-hidden="true" />;
    case 'good':
      return <Check className={`${iconCls} stroke-[2.8]`} aria-hidden="true" />;
    case 'best':
      return <Star className={`${iconCls} fill-current`} aria-hidden="true" />;
    case 'miss':
      return <X className={`${iconCls} stroke-[2.8]`} aria-hidden="true" />;
    default:
      return <span>{(CHESS_RATINGS[ratingId] ?? CHESS_RATINGS.good).code}</span>;
  }
}
